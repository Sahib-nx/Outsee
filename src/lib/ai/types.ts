import type { AiProvider } from "@/types/database";

export type AiErrorCode =
  | "missing_key"
  | "invalid_key"
  | "rate_limited"
  | "provider_unavailable"
  | "timeout"
  | "bad_request"
  | "empty_response"
  | "unknown";

export class AiProviderError extends Error {
  readonly code: AiErrorCode;
  readonly provider: AiProvider;
  readonly status?: number;

  constructor(code: AiErrorCode, provider: AiProvider, message: string, status?: number) {
    super(message);
    this.name = "AiProviderError";
    this.code = code;
    this.provider = provider;
    this.status = status;
  }
}

export interface AiChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface AiStreamParams {
  apiKey: string;
  model: string;
  systemPrompt: string;
  messages: AiChatMessage[];
  maxOutputTokens: number;
  signal: AbortSignal;
}

export interface AiStreamResult {
  stream: ReadableStream<string>;
  usagePromise: Promise<AiUsage>;
}

export interface AiProviderAdapter {
  readonly provider: AiProvider;
  testConnection(params: { apiKey: string; model: string; signal: AbortSignal }): Promise<{
    ok: boolean;
    usage?: AiUsage;
    errorCode?: AiErrorCode;
    message?: string;
  }>;
  streamChat(params: AiStreamParams): Promise<AiStreamResult>;
}
