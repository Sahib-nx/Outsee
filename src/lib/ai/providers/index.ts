import { geminiAdapter } from "@/lib/ai/providers/gemini";
import { nemotronAdapter } from "@/lib/ai/providers/nemotron";
import type { AiProviderAdapter } from "@/lib/ai/types";
import type { AiProvider } from "@/types/database";

/**
 * Returns the exact requested provider adapter.
 * Never silently falls back to a different provider on failure.
 */
export function getAiProviderAdapter(provider: AiProvider): AiProviderAdapter {
  if (provider === "gemini") return geminiAdapter;
  if (provider === "nemotron") return nemotronAdapter;
  throw new Error(`Unsupported AI provider: ${String(provider)}`);
}
