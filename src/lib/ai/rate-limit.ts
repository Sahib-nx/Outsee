import { AI_LIMITS } from "@/lib/ai/constants";
import { getServerAdminClient } from "@/lib/supabase/admin";

/**
 * DB-backed sliding-window rate limiter (works consistently across serverless instances).
 */
export async function checkAiRateLimit(
  userId: string,
  kind: "request" | "test",
): Promise<{ allowed: boolean; remaining: number }> {
  const admin = getServerAdminClient();
  if (!admin) return { allowed: true, remaining: AI_LIMITS.maxRequestsPerHour };

  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const limit = kind === "test" ? AI_LIMITS.maxTestsPerHour : AI_LIMITS.maxRequestsPerHour;

  let query = admin
    .from("ai_usage_records")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", since);

  if (kind === "test") {
    query = query.eq("context_type", "test");
  } else {
    query = query.neq("context_type", "test");
  }

  const { count } = await query;
  const used = count ?? 0;
  return { allowed: used < limit, remaining: Math.max(0, limit - used) };
}

export async function recordAiUsage(params: {
  userId: string;
  provider: "gemini" | "nemotron";
  model: string;
  contextType: "personal" | "group" | "test";
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  status: "ok" | "error" | "timeout" | "rate_limited";
  errorCode?: string | null;
}) {
  const admin = getServerAdminClient();
  if (!admin) return;
  await admin.from("ai_usage_records").insert({
    user_id: params.userId,
    provider: params.provider,
    model: params.model,
    context_type: params.contextType,
    input_tokens: params.inputTokens ?? 0,
    output_tokens: params.outputTokens ?? 0,
    latency_ms: params.latencyMs ?? null,
    status: params.status,
    error_code: params.errorCode ?? null,
  });
}
