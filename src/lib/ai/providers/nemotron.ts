import {
  AiProviderError,
  type AiProviderAdapter,
  type AiStreamParams,
  type AiStreamResult,
  type AiUsage,
} from "@/lib/ai/types";

const NVIDIA_ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions";

interface NemotronSseChunk {
  error?: { message?: string; code?: string | number; type?: string };
  choices?: {
    finish_reason?: string | null;
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
    };
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

function parseProviderErrorMessage(bodyText: string): string {
  if (!bodyText) return "";
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: string } | string;
      message?: string;
      detail?: string;
    };
    if (typeof parsed.error === "string") return parsed.error;
    return parsed.error?.message ?? parsed.message ?? parsed.detail ?? "";
  } catch {
    return "";
  }
}

function mapNemotronError(status: number, bodyText = ""): AiProviderError {
  const detail = parseProviderErrorMessage(bodyText);
  if (
    status === 401 ||
    status === 403 ||
    /invalid.{0,12}(api.?key|token)|unauthorized/i.test(detail)
  ) {
    return new AiProviderError(
      "invalid_key",
      "nemotron",
      "NVIDIA rejected the API key. Check your key in AI Settings.",
      status,
    );
  }
  if (status === 429) {
    return new AiProviderError(
      "rate_limited",
      "nemotron",
      "NVIDIA NIM rate limit exceeded. Wait a moment or choose another provider in AI Settings.",
      status,
    );
  }
  if (status === 400 || status === 404) {
    return new AiProviderError(
      "bad_request",
      "nemotron",
      detail
        ? `NVIDIA rejected the request: ${detail.slice(0, 140)}`
        : "NVIDIA rejected the selected model or request. Verify your model in AI Settings.",
      status,
    );
  }
  if (status >= 500) {
    return new AiProviderError(
      "provider_unavailable",
      "nemotron",
      "NVIDIA NIM is temporarily unavailable.",
      status,
    );
  }
  return new AiProviderError("unknown", "nemotron", "NVIDIA Nemotron request failed.", status);
}

export const nemotronAdapter: AiProviderAdapter = {
  provider: "nemotron",

  async testConnection({ apiKey, model, signal }) {
    try {
      const res = await fetch(NVIDIA_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "Reply with OK" }],
          max_tokens: 16,
          temperature: 0,
          stream: false,
          // Disable extended reasoning so Nemotron answers directly within the small probe budget
          chat_template_kwargs: { enable_thinking: false },
        }),
        signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        const err = mapNemotronError(res.status, errBody);
        return { ok: false, errorCode: err.code, message: err.message };
      }

      const data = (await res.json()) as {
        choices?: {
          message?: { content?: string | null; reasoning_content?: string | null };
          finish_reason?: string | null;
        }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };

      const content = data.choices?.[0]?.message?.content?.trim() ?? "";
      if (!content) {
        return {
          ok: false,
          errorCode: "empty_response",
          message:
            "NVIDIA responded without assistant answer content (possible reasoning-only output). Try testing again or verify the model.",
        };
      }

      return {
        ok: true,
        usage: {
          inputTokens: data.usage?.prompt_tokens ?? 0,
          outputTokens: data.usage?.completion_tokens ?? 0,
        },
      };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return { ok: false, errorCode: "timeout", message: "NVIDIA connection test timed out." };
      }
      return {
        ok: false,
        errorCode: "provider_unavailable",
        message: "Could not reach NVIDIA NIM.",
      };
    }
  },

  async streamChat(params: AiStreamParams): Promise<AiStreamResult> {
    let res: Response;
    try {
      res = await fetch(NVIDIA_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          Authorization: `Bearer ${params.apiKey}`,
        },
        body: JSON.stringify({
          model: params.model,
          messages: [
            { role: "system", content: params.systemPrompt },
            ...params.messages.map((m) => ({ role: m.role, content: m.content })),
          ],
          max_tokens: params.maxOutputTokens,
          temperature: 0.7,
          stream: true,
          stream_options: { include_usage: true },
          // Disable extended Chain-of-Thought thinking for responsive conversational chat
          chat_template_kwargs: { enable_thinking: false },
        }),
        signal: params.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new AiProviderError(
          "timeout",
          "nemotron",
          "NVIDIA Nemotron request was cancelled or timed out.",
        );
      }
      throw new AiProviderError(
        "provider_unavailable",
        "nemotron",
        "Could not connect to NVIDIA NIM.",
      );
    }

    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => "");
      throw mapNemotronError(res.status, errBody);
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
        let sawReasoning = false;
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

          let parsed: NemotronSseChunk;
          try {
            parsed = JSON.parse(payload) as NemotronSseChunk;
          } catch {
            // Skip partial or malformed SSE JSON frame safely
            return;
          }

          if (parsed.error) {
            throw new AiProviderError(
              "provider_unavailable",
              "nemotron",
              parsed.error.message?.slice(0, 140) || "NVIDIA NIM returned a streaming error.",
            );
          }

          if (parsed.usage) {
            finalUsage.inputTokens = parsed.usage.prompt_tokens ?? finalUsage.inputTokens;
            finalUsage.outputTokens = parsed.usage.completion_tokens ?? finalUsage.outputTokens;
          }

          const choice = parsed.choices?.[0];
          const reasoningDelta = choice?.delta?.reasoning_content;
          if (reasoningDelta) {
            // Deliberately keep reasoning tokens separate; never leak or persist as assistant reply
            sawReasoning = true;
          }

          const contentDelta = choice?.delta?.content;
          if (typeof contentDelta === "string" && contentDelta.length > 0) {
            emittedContent = true;
            controller.enqueue(contentDelta);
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

          // Flush trailing decoder bytes and any final buffered SSE line without newline
          buffer += decoder.decode();
          if (buffer.trim() && !sawDone) {
            processLine(buffer);
          }

          if (!emittedContent) {
            throw new AiProviderError(
              "empty_response",
              "nemotron",
              sawReasoning
                ? "NVIDIA Nemotron used its token budget on reasoning without returning an answer. Please retry with a shorter prompt."
                : "NVIDIA Nemotron returned an empty response. Please retry.",
            );
          }

          controller.close();
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") {
            controller.error(
              new AiProviderError(
                "timeout",
                "nemotron",
                "NVIDIA Nemotron request was cancelled or timed out.",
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
