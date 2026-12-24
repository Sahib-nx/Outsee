import {
  AiProviderError,
  type AiProviderAdapter,
  type AiStreamParams,
  type AiStreamResult,
  type AiUsage,
} from "@/lib/ai/types";

const NVIDIA_ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions";

function mapNemotronError(status: number): AiProviderError {
  if (status === 401 || status === 403) {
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
      "NVIDIA rejected the selected model or request. Verify your model in AI Settings.",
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
          max_tokens: 8,
          stream: false,
        }),
        signal,
      });

      if (!res.ok) {
        const err = mapNemotronError(res.status);
        return { ok: false, errorCode: err.code, message: err.message };
      }

      const data = (await res.json()) as {
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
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
      throw mapNemotronError(res.status);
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
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? "";

            for (const line of lines) {
              if (!line.startsWith("data:")) continue;
              const payload = line.slice(5).trim();
              if (!payload || payload === "[DONE]") continue;
              try {
                const parsed = JSON.parse(payload) as {
                  choices?: { delta?: { content?: string | null } }[];
                  usage?: { prompt_tokens?: number; completion_tokens?: number };
                };
                const delta = parsed.choices?.[0]?.delta?.content;
                if (delta) controller.enqueue(delta);
                if (parsed.usage) {
                  finalUsage.inputTokens = parsed.usage.prompt_tokens ?? finalUsage.inputTokens;
                  finalUsage.outputTokens =
                    parsed.usage.completion_tokens ?? finalUsage.outputTokens;
                }
              } catch {
                // Skip malformed SSE chunk safely
              }
            }
          }
          controller.close();
        } catch (err) {
          controller.error(err);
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
