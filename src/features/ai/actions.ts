"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AI_LIMITS } from "@/lib/ai/constants";
import { decryptApiKey, encryptApiKey, isEncryptionConfigured } from "@/lib/ai/crypto";
import { getAiProviderAdapter } from "@/lib/ai/providers";
import { checkAiRateLimit, recordAiUsage } from "@/lib/ai/rate-limit";
import { toSafeErrorMessage } from "@/lib/errors";
import { getServerAdminClient } from "@/lib/supabase/admin";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { AiPersonality, AiProvider } from "@/types/database";
import type { ActionResult } from "@/types/result";

const saveKeySchema = z.object({
  provider: z.enum(["gemini", "nemotron"]),
  apiKey: z.string().trim().min(12, "API key looks too short").max(300),
});

const prefsSchema = z.object({
  defaultProvider: z.enum(["gemini", "nemotron"]),
  geminiModel: z.string().trim().min(2).max(100),
  nemotronModel: z.string().trim().min(2).max(120),
  personality: z.enum(["playful", "funny", "respectful", "serious", "balanced"]),
});

export async function saveAiProviderKeyAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  if (!isEncryptionConfigured()) {
    return {
      ok: false,
      error: "Server encryption for AI provider keys is not configured yet.",
    };
  }

  const parsed = saveKeySchema.safeParse({
    provider: formData.get("provider"),
    apiKey: formData.get("apiKey"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Enter a valid API key." };
  }

  const admin = getServerAdminClient();
  if (!admin) return { ok: false, error: "Server storage is not configured." };

  let encrypted;
  try {
    encrypted = encryptApiKey(parsed.data.apiKey);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not encrypt API key.",
    };
  }

  const { error } = await admin.from("ai_provider_credentials").upsert(
    {
      user_id: user.id,
      provider: parsed.data.provider,
      key_ciphertext: encrypted.ciphertext,
      key_iv: encrypted.iv,
      key_auth_tag: encrypted.authTag,
      key_last4: encrypted.last4,
      status: "untested",
      last_error_code: null,
    },
    { onConflict: "user_id,provider" },
  );

  if (error) return { ok: false, error: toSafeErrorMessage(error, "Could not save API key.") };
  revalidatePath("/settings/ai");
  return {
    ok: true,
    data: undefined,
    message: `Encrypted ${parsed.data.provider === "gemini" ? "Gemini" : "NVIDIA Nemotron"} key saved (••••${encrypted.last4}). Run a connection test to verify.`,
  };
}

export async function removeAiProviderKeyAction(provider: AiProvider): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };
  const admin = getServerAdminClient();
  if (!admin) return { ok: false, error: "Server storage is not configured." };

  await admin
    .from("ai_provider_credentials")
    .delete()
    .eq("user_id", user.id)
    .eq("provider", provider);
  revalidatePath("/settings/ai");
  return { ok: true, data: undefined, message: "Saved key removed." };
}

export async function testAiProviderKeyAction(provider: AiProvider): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const admin = getServerAdminClient();
  if (!admin) return { ok: false, error: "Server storage is not configured." };

  const limit = await checkAiRateLimit(user.id, "test");
  if (!limit.allowed) {
    return {
      ok: false,
      error: "Connection test rate limit reached (10 per hour). Please wait a bit.",
    };
  }

  const [{ data: cred }, { data: pref }] = await Promise.all([
    admin
      .from("ai_provider_credentials")
      .select("key_ciphertext, key_iv, key_auth_tag")
      .eq("user_id", user.id)
      .eq("provider", provider)
      .maybeSingle(),
    admin
      .from("user_ai_preferences")
      .select("gemini_model, nemotron_model")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  if (!cred) {
    return { ok: false, error: "No API key saved for this provider yet." };
  }

  let apiKey: string;
  try {
    apiKey = decryptApiKey({
      ciphertext: cred.key_ciphertext,
      iv: cred.key_iv,
      authTag: cred.key_auth_tag,
    });
  } catch {
    return {
      ok: false,
      error: "Could not decrypt the stored API key. Please re-save your key or contact support.",
    };
  }

  const model =
    provider === "gemini"
      ? (pref?.gemini_model ?? "gemini-3.5-flash-lite")
      : (pref?.nemotron_model ?? "nvidia/nemotron-3.5-lightning-30b-a3b");

  const adapter = getAiProviderAdapter(provider);
  const start = Date.now();
  const result = await adapter.testConnection({
    apiKey,
    model,
    signal: AbortSignal.timeout(AI_LIMITS.testTimeoutMs),
  });
  const latencyMs = Date.now() - start;

  const nextStatus = result.ok
    ? "connected"
    : result.errorCode === "invalid_key"
      ? "invalid"
      : "unavailable";

  await Promise.all([
    admin
      .from("ai_provider_credentials")
      .update({
        status: nextStatus,
        last_tested_at: new Date().toISOString(),
        last_error_code: result.ok ? null : (result.errorCode ?? "unknown"),
      })
      .eq("user_id", user.id)
      .eq("provider", provider),
    recordAiUsage({
      userId: user.id,
      provider,
      model,
      contextType: "test",
      inputTokens: result.usage?.inputTokens ?? 0,
      outputTokens: result.usage?.outputTokens ?? 0,
      latencyMs,
      status: result.ok ? "ok" : result.errorCode === "timeout" ? "timeout" : "error",
      errorCode: result.errorCode ?? null,
    }),
  ]);

  revalidatePath("/settings/ai");
  if (!result.ok) {
    return { ok: false, error: result.message ?? "Provider connection failed." };
  }
  return {
    ok: true,
    data: undefined,
    message: `Connected to ${provider} (${model}) in ${latencyMs} ms.`,
  };
}

export async function saveAiPreferencesAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = prefsSchema.safeParse({
    defaultProvider: formData.get("defaultProvider"),
    geminiModel: formData.get("geminiModel"),
    nemotronModel: formData.get("nemotronModel"),
    personality: formData.get("personality"),
  });
  if (!parsed.success) return { ok: false, error: "Invalid AI preferences." };

  const supabase = await createClient();
  const { error } = await supabase.from("user_ai_preferences").upsert(
    {
      user_id: user.id,
      default_provider: parsed.data.defaultProvider,
      gemini_model: parsed.data.geminiModel,
      nemotron_model: parsed.data.nemotronModel,
      personality: parsed.data.personality,
    },
    { onConflict: "user_id" },
  );

  if (error) return { ok: false, error: toSafeErrorMessage(error, "Could not save preferences.") };
  revalidatePath("/settings/ai");
  revalidatePath("/assistant");
  return { ok: true, data: undefined, message: "AI preferences saved." };
}

export async function updateGroupAiPersonalityAction(
  groupId: string,
  personality: AiPersonality,
  enabledInChat: boolean,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(groupId)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { error } = await supabase.from("group_ai_settings").upsert(
    {
      group_id: groupId,
      personality,
      enabled_in_chat: enabledInChat,
      updated_by: user.id,
    },
    { onConflict: "group_id" },
  );
  if (error) {
    return { ok: false, error: "Only group owners and admins can change group AI settings." };
  }
  revalidatePath(`/groups/${groupId}`);
  return { ok: true, data: undefined, message: "Group AI settings updated." };
}

export async function deleteAiConversationAction(conversationId: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(conversationId)) return { ok: false, error: "Invalid request." };
  const supabase = await createClient();
  await supabase.from("ai_conversations").delete().eq("id", conversationId).eq("user_id", user.id);
  revalidatePath("/assistant");
  return { ok: true, data: undefined };
}

/**
 * Explicitly confirmed execution of an AI action proposal.
 * Prevents duplicate execution via status === 'proposed' guard.
 * Financial transactions are NEVER auto-created (expense_draft redirects user to Expenses tab).
 */
export async function resolveAiActionProposal(
  proposalId: string,
  decision: "confirm" | "reject",
): Promise<ActionResult<{ redirectTab?: string; outingId?: string }>> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(proposalId)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { data: proposal } = await supabase
    .from("ai_action_proposals")
    .select("id, user_id, outing_id, action_type, payload, status")
    .eq("id", proposalId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!proposal) return { ok: false, error: "Action proposal not found." };
  if (proposal.status !== "proposed") {
    return { ok: false, error: "This action proposal has already been handled." };
  }

  if (decision === "reject") {
    await supabase
      .from("ai_action_proposals")
      .update({ status: "rejected", resolved_at: new Date().toISOString() })
      .eq("id", proposalId)
      .eq("user_id", user.id);
    return { ok: true, data: {}, message: "Proposal dismissed." };
  }

  const payload = proposal.payload as { title?: string; quantity?: number };
  const title = String(payload.title ?? "")
    .trim()
    .slice(0, 140);
  if (!proposal.outing_id || !title) {
    return { ok: false, error: "Attach an outing before confirming this item." };
  }

  let targetId: string | null = null;
  let redirectTab = "overview";

  if (proposal.action_type === "expense_draft") {
    redirectTab = "expenses";
  } else if (proposal.action_type === "equipment_item") {
    const { data, error } = await supabase
      .from("outing_equipment_items")
      .insert({
        outing_id: proposal.outing_id,
        name: title,
        quantity: payload.quantity ?? 1,
        scope: "shared",
        status: "needed",
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !data) return { ok: false, error: "Could not add equipment item." };
    targetId = data.id;
    redirectTab = "equipment";
  } else if (proposal.action_type === "food_item") {
    const { data, error } = await supabase
      .from("outing_food_items")
      .insert({
        outing_id: proposal.outing_id,
        name: title,
        category: "supplies",
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !data) return { ok: false, error: "Could not add food item." };
    targetId = data.id;
    redirectTab = "food";
  } else if (proposal.action_type === "task" || proposal.action_type === "itinerary_note") {
    const { data, error } = await supabase
      .from("outing_tasks")
      .insert({
        outing_id: proposal.outing_id,
        title,
        priority: "medium",
        status: "pending",
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !data) return { ok: false, error: "Could not create task." };
    targetId = data.id;
    redirectTab = "tasks";
  } else if (proposal.action_type === "checklist_item") {
    const { data: lists } = await supabase
      .from("outing_checklists")
      .select("id")
      .eq("outing_id", proposal.outing_id)
      .order("created_at", { ascending: true })
      .limit(1);
    let checklistId = lists?.[0]?.id ?? null;
    if (!checklistId) {
      const { data: created } = await supabase
        .from("outing_checklists")
        .insert({
          outing_id: proposal.outing_id,
          title: "Preparation Checklist",
          created_by: user.id,
        })
        .select("id")
        .single();
      checklistId = created?.id ?? null;
    }
    if (!checklistId) return { ok: false, error: "Could not open checklist." };
    const { data, error } = await supabase
      .from("outing_checklist_items")
      .insert({
        checklist_id: checklistId,
        outing_id: proposal.outing_id,
        label: title,
        category: "essentials",
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !data) return { ok: false, error: "Could not add checklist item." };
    targetId = data.id;
    redirectTab = "checklists";
  }

  await supabase
    .from("ai_action_proposals")
    .update({
      status: "confirmed",
      result_target_id: targetId,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", proposalId)
    .eq("user_id", user.id);

  revalidatePath(`/outings/${proposal.outing_id}`);
  return {
    ok: true,
    data: { redirectTab, outingId: proposal.outing_id },
    message:
      proposal.action_type === "expense_draft"
        ? "Open the Expenses tab to confirm payers and split."
        : "Action added to outing.",
  };
}
