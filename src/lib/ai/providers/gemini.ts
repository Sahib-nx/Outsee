import {
  AiProviderError,
  type AiProviderAdapter,
  type AiStreamParams,
  type AiStreamResult,
  type AiUsage,
} from "@/lib/ai/types";

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

function isGeminiInvalidKeyBody(bodyText: string): boolean {
  if (!bodyText) return false;
  if (/API_KEY_INVALID|API key not valid|API key expired/i.test(bodyText)) {
    return true;
  }
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: {
        message?: string;
        details?: { reason?: string }[];
      };
    };
    const message = parsed.error?.message ?? "";
    if (/API key not valid|API_KEY_INVALID|invalid api key/i.test(message)) {
      return true;
    }
    if (parsed.error?.details?.some((d) => d.reason === "API_KEY_INVALID")) {
      return true;
    }
  } catch {
    // Non-JSON error response; fall back to status mapping
  }
  return false;
}

function mapGeminiError(status: number, bodyText = ""): AiProviderError {
  if (status === 401 || status === 403 || (status === 400 && isGeminiInvalidKeyBody(bodyText))) {
    return new AiProviderError(
      "invalid_key",
      "gemini",
      "Gemini rejected the API key. Check your key in AI Settings.",
      status,
    );
  }
  if (status === 429) {
    return new AiProviderError(
      "rate_limited",
      "gemini",
      "Gemini rate limit exceeded. Wait a moment or choose another provider in AI Settings.",
      status,
    );
  }
  if (status === 400 || status === 404) {
    return new AiProviderError(
      "bad_request",
      "gemini",
      "Gemini rejected the model or request. Verify the selected model in AI Settings.",
      status,
    );
  }
  if (status >= 500) {
    return new AiProviderError(
      "provider_unavailable",
      "gemini",
      "Google Gemini is temporarily unavailable.",
      status,
    );
  }
  return new AiProviderError("unknown", "gemini", "Gemini request failed.", status);
}

export const geminiAdapter: AiProviderAdapter = {
  provider: "gemini",

  async testConnection({ apiKey, model, signal }) {
    const endpoint = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`;
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Reply with OK" }] }],
          generationConfig: { maxOutputTokens: 8 },
        }),
        signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        const err = mapGeminiError(res.status, errBody);
        return { ok: false, errorCode: err.code, message: err.message };
      }

      const data = (await res.json()) as {
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      return {
        ok: true,
        usage: {
          inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
        },
      };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return { ok: false, errorCode: "timeout", message: "Gemini connection test timed out." };
      }
      return {
        ok: false,
        errorCode: "provider_unavailable",
        message: "Could not reach Google Gemini.",
      };
    }
  },

  async streamChat(params: AiStreamParams): Promise<AiStreamResult> {
    const endpoint = `${GEMINI_BASE}/${encodeURIComponent(params.model)}:streamGenerateContent?alt=sse`;
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": params.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: params.systemPrompt }] },
          contents: params.messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
          generationConfig: {
            maxOutputTokens: params.maxOutputTokens,
            temperature: 0.7,
          },
        }),
        signal: params.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new AiProviderError(
          "timeout",
          "gemini",
          "Gemini request was cancelled or timed out.",
        );
      }
      throw new AiProviderError(
        "provider_unavailable",
        "gemini",
        "Could not connect to Google Gemini.",
      );
    }

    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => "");
      throw mapGeminiError(res.status, errBody);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let resolveUsage!: (u: AiUsage) => void;
    const usagePromise = new Promise<AiUsage>((resolve) => {
      resolveUsage = resolve;
    });
    const finalUsage: AiUsage = { inputTokens: 0, outputTokens: 0 };

    const stream = new ReadableStream<string>({
      async start(controller) {
        let buffer = "";
        let emittedContent = false;
        let sawDone = false;

        const processLine = (rawLine: string) => {
          const line = rawLine.trim();
          if (!line || line.startsWith(":") || !line.startsWith("data:")) return;
          const payload = line.slice(5).trim();
          if (!payload) return;
          if (payload === "[DONE]") {
            sawDone = true;
            return;
          }
          let parsed: {
            error?: { message?: string };
            candidates?: { content?: { parts?: { text?: string }[] } }[];
            usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
          };
          try {
            parsed = JSON.parse(payload);
          } catch {
            // Skip malformed SSE chunk safely
            return;
          }

          if (parsed.error) {
            throw new AiProviderError(
              "provider_unavailable",
              "gemini",
              parsed.error.message?.slice(0, 140) || "Gemini returned a streaming error.",
            );
          }

          const text = parsed.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
          if (text) {
            emittedContent = true;
            controller.enqueue(text);
          }
          if (parsed.usageMetadata) {
            finalUsage.inputTokens =
              parsed.usageMetadata.promptTokenCount ?? finalUsage.inputTokens;
            finalUsage.outputTokens =
              parsed.usageMetadata.candidatesTokenCount ?? finalUsage.outputTokens;
          }
        };

        try {
          while (!sawDone) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? "";

            for (const line of lines) {
              processLine(line);
              if (sawDone) break;
            }
          }

          // Flush final decoder bytes and any trailing SSE line without newline
          buffer += decoder.decode();
          if (buffer.trim() && !sawDone) {
            processLine(buffer);
          }

          if (!emittedContent) {
            throw new AiProviderError(
              "empty_response",
              "gemini",
              "Gemini returned an empty response. Please retry.",
            );
          }

          controller.close();
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") {
            controller.error(
              new AiProviderError(
                "timeout",
                "gemini",
                "Gemini request was cancelled or timed out.",
              ),
            );
          } else {
            controller.error(err);
          }
        } finally {
          resolveUsage(finalUsage);
        }
      },
      cancel() {
        reader.cancel().catch(() => undefined);
      },
    });

    return { stream, usagePromise };
  },
};
