import {
  buildCanonicalMoneySummaryInput,
  buildMoneySummaryPrompt,
  computeMoneyInputHash,
  isMoneySummaryPendingStuck,
  type OutingMoneySummaryView,
} from "@/features/expenses/money-summary";
import { getOutingExpensesWithMembers } from "@/features/expenses/queries";
import { decryptApiKey } from "@/lib/ai/crypto";
import { getAiProviderAdapter } from "@/lib/ai/providers";
import { AI_PROVIDERS } from "@/lib/ai/constants";
import { recordAiUsage } from "@/lib/ai/rate-limit";
import { AiProviderError } from "@/lib/ai/types";
import { getServerAdminClient } from "@/lib/supabase/admin";
import type { AiProvider } from "@/types/database";

const SUMMARY_SYSTEM_PROMPT = [
  "You write a short, helpful 1–2 sentence money summary for an outing group.",
  "Use ONLY the exact calculated numbers supplied by the app. NEVER calculate, adjust, round, or invent any money value, split, or transfer.",
  "Mention the biggest spending category and who still needs to pay (or note everyone is settled / split is outdated).",
  "Output plain text only (no markdown headings, no JSON, no emojis, max 280 characters).",
].join(" ");

export interface TriggerMoneySummaryResult {
  outcome:
    | "disabled"
    | "skipped_unchanged"
    | "skipped_pending"
    | "skipped_no_expenses"
    | "no_owner_key"
    | "not_configured"
    | "ready"
    | "failed";
  errorCode?: string;
}

/**
 * Server-only, single-flight AI money summary generator.
 * Strict guarantees:
 * 1. Runs ONLY when the group owner enabled `money_ai_summary_enabled` (default OFF).
 * 2. Uses ONLY the group owner's encrypted BYOK key — NEVER another member's key.
 * 3. Computes SHA-256 input_hash from app/DB-calculated values only; skips if unchanged.
 * 4. Reclaims stuck 'pending' rows older than 90 s.
 * 5. Writes result ONLY when the stored input_hash still matches (stale slow responses cannot overwrite newer numbers).
 * 6. Never throws or blocks normal Money operations.
 */
export async function maybeGenerateOutingMoneySummary(
  outingId: string,
  opts?: { forceRetry?: boolean },
): Promise<TriggerMoneySummaryResult> {
  const admin = getServerAdminClient();
  if (!admin) return { outcome: "not_configured" };

  try {
    const { data: outing } = await admin
      .from("outings")
      .select("id, group_id")
      .eq("id", outingId)
      .maybeSingle();
    if (!outing) return { outcome: "failed", errorCode: "outing_not_found" };

    // 1. Check owner opt-in toggle & find group owner (NEVER use non-owner keys)
    const [aiSettingRes, ownerRes] = await Promise.all([
      admin
        .from("group_ai_settings")
        .select("money_ai_summary_enabled")
        .eq("group_id", outing.group_id)
        .maybeSingle(),
      admin
        .from("group_members")
        .select("user_id")
        .eq("group_id", outing.group_id)
        .eq("role", "owner")
        .order("joined_at", { ascending: true })
        .limit(1)
        .maybeSingle(),
    ]);

    if (aiSettingRes.error?.code === "42703" || !aiSettingRes.data?.money_ai_summary_enabled) {
      return { outcome: "disabled" };
    }
    const ownerUserId = ownerRes.data?.user_id;
    if (!ownerUserId) {
      return { outcome: "no_owner_key" };
    }

    // 2. Compute canonical calculated snapshot & hash
    const { members, expensesData } = await getOutingExpensesWithMembers(outingId, outing.group_id);
    if (expensesData.summary.totalExpensesMinor <= 0) {
      return { outcome: "skipped_no_expenses" };
    }

    const canonical = buildCanonicalMoneySummaryInput({
      currencyCode: expensesData.currencyCode,
      expenses: expensesData.expenses.map((e) => ({
        amountMinor: e.amountMinor,
        category: e.category,
      })),
      members: members.map((m) => ({ userId: m.userId, displayName: m.displayName })),
      summary: expensesData.summary,
      split: expensesData.split,
      splitOutdated: expensesData.splitOutdated,
    });
    const inputHash = await computeMoneyInputHash(canonical);

    // 3. Check existing summary row (skip unchanged; reclaim stuck pending)
    const { data: existing, error: existingErr } = await admin
      .from("outing_money_summaries")
      .select("outing_id, input_hash, status, claimed_at")
      .eq("outing_id", outingId)
      .maybeSingle();

    if (existingErr?.code === "42P01" || existingErr?.code === "PGRST205") {
      return { outcome: "not_configured" };
    }

    if (existing && existing.input_hash === inputHash) {
      if (existing.status === "ready") {
        return { outcome: "skipped_unchanged" };
      }
      if (existing.status === "pending" && !isMoneySummaryPendingStuck(existing.claimed_at)) {
        return { outcome: "skipped_pending" };
      }
      if (existing.status === "failed" && !opts?.forceRetry) {
        return { outcome: "skipped_unchanged" };
      }
    }

    // 4. Load ONLY the group owner's AI preferences & encrypted key
    const [{ data: ownerPrefs }, { data: ownerCreds }] = await Promise.all([
      admin
        .from("user_ai_preferences")
        .select("default_provider, gemini_model, nemotron_model")
        .eq("user_id", ownerUserId)
        .maybeSingle(),
      admin
        .from("ai_provider_credentials")
        .select("provider, key_ciphertext, key_iv, key_auth_tag")
        .eq("user_id", ownerUserId),
    ]);

    const preferred: AiProvider = ownerPrefs?.default_provider ?? "gemini";
    const cred =
      (ownerCreds ?? []).find((c) => c.provider === preferred) ?? (ownerCreds ?? [])[0] ?? null;

    if (!cred) {
      return { outcome: "no_owner_key" };
    }

    const provider = cred.provider as AiProvider;
    const model =
      provider === "gemini"
        ? (ownerPrefs?.gemini_model ?? AI_PROVIDERS.gemini.defaultModel)
        : (ownerPrefs?.nemotron_model ?? AI_PROVIDERS.nemotron.defaultModel);

    // 5. Claim row atomically as pending for this inputHash
    const nowIso = new Date().toISOString();
    const { error: claimErr } = await admin.from("outing_money_summaries").upsert(
      {
        outing_id: outingId,
        input_hash: inputHash,
        summary: null,
        status: "pending",
        provider,
        model,
        generated_by: ownerUserId,
        claimed_at: nowIso,
        error_code: null,
      },
      { onConflict: "outing_id" },
    );
    if (claimErr) {
      return { outcome: "failed", errorCode: "claim_failed" };
    }

    let apiKey: string;
    try {
      apiKey = decryptApiKey({
        ciphertext: cred.key_ciphertext,
        iv: cred.key_iv,
        authTag: cred.key_auth_tag,
      });
    } catch {
      await admin
        .from("outing_money_summaries")
        .update({ status: "failed", error_code: "decrypt_failed", claimed_at: null })
        .eq("outing_id", outingId)
        .eq("input_hash", inputHash);
      return { outcome: "failed", errorCode: "decrypt_failed" };
    }

    const adapter = getAiProviderAdapter(provider);
    const startMs = Date.now();
    let generated = "";
    let usage = { inputTokens: 0, outputTokens: 0 };

    try {
      const streamRes = await adapter.streamChat({
        apiKey,
        model,
        systemPrompt: SUMMARY_SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildMoneySummaryPrompt(canonical) }],
        maxOutputTokens: 160,
        signal: AbortSignal.timeout(15_000),
      });

      const reader = streamRes.stream.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        generated += value;
      }
      usage = await streamRes.usagePromise;
    } catch (err) {
      const errorCode =
        err instanceof AiProviderError ? err.code : err instanceof Error ? err.name : "ai_error";
      // Save failure ONLY if input_hash still matches latest numbers
      await admin
        .from("outing_money_summaries")
        .update({
          status: "failed",
          error_code: errorCode.slice(0, 64),
          claimed_at: null,
        })
        .eq("outing_id", outingId)
        .eq("input_hash", inputHash);

      await recordAiUsage({
        userId: ownerUserId,
        provider,
        model,
        contextType: "group",
        latencyMs: Date.now() - startMs,
        status: errorCode === "timeout" ? "timeout" : "error",
        errorCode,
      });
      return { outcome: "failed", errorCode };
    }

    const cleanSummary = generated.replace(/\s+/g, " ").trim().slice(0, 500);
    if (!cleanSummary) {
      await admin
        .from("outing_money_summaries")
        .update({ status: "failed", error_code: "empty_response", claimed_at: null })
        .eq("outing_id", outingId)
        .eq("input_hash", inputHash);
      return { outcome: "failed", errorCode: "empty_response" };
    }

    // 6. CRITICAL stale-write guard: save result ONLY if input_hash STILL matches latest numbers!
    const { data: savedRow } = await admin
      .from("outing_money_summaries")
      .update({
        summary: cleanSummary,
        status: "ready",
        provider,
        model,
        generated_by: ownerUserId,
        generated_at: new Date().toISOString(),
        claimed_at: null,
        error_code: null,
      })
      .eq("outing_id", outingId)
      .eq("input_hash", inputHash)
      .select("outing_id")
      .maybeSingle();

    await recordAiUsage({
      userId: ownerUserId,
      provider,
      model,
      contextType: "group",
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      latencyMs: Date.now() - startMs,
      status: savedRow ? "ok" : "error",
      errorCode: savedRow ? null : "stale_hash_discarded",
    });

    return savedRow ? { outcome: "ready" } : { outcome: "skipped_unchanged" };
  } catch {
    return { outcome: "failed", errorCode: "unexpected_error" };
  }
}

export async function readOutingMoneySummaryView(
  supabase: ReturnType<typeof Object> & {
    from: (table: string) => {
      select: (cols: string) => {
        eq: (
          col: string,
          val: string,
        ) => {
          maybeSingle: () => Promise<{
            data: {
              outing_id: string;
              input_hash: string;
              summary: string | null;
              status: "pending" | "ready" | "failed";
              provider: "gemini" | "nemotron" | null;
              model: string | null;
              generated_at: string | null;
              error_code: string | null;
              claimed_at: string | null;
            } | null;
            error: { code?: string } | null;
          }>;
        };
      };
    };
  },
  outingId: string,
  currentInputHash: string,
): Promise<OutingMoneySummaryView | null> {
  const { data, error } = await supabase
    .from("outing_money_summaries")
    .select(
      "outing_id, input_hash, summary, status, provider, model, generated_at, error_code, claimed_at",
    )
    .eq("outing_id", outingId)
    .maybeSingle();

  if (error || !data) return null;
  const matchesCurrent =
    data.status === "ready" &&
    Boolean(data.summary?.trim()) &&
    data.input_hash === currentInputHash;

  return {
    outingId: data.outing_id,
    inputHash: data.input_hash,
    summary: matchesCurrent ? data.summary : null, // NEVER expose stale summary text
    status: data.status,
    provider: data.provider,
    model: data.model,
    generatedAt: data.generated_at,
    errorCode: data.error_code,
    claimedAt: data.claimed_at,
    matchesCurrent,
  };
}
