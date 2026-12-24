import { cache } from "react";
import { AI_PROVIDERS } from "@/lib/ai/constants";
import { isEncryptionConfigured, maskApiKey } from "@/lib/ai/crypto";
import { isSupabaseConfigured } from "@/lib/env";
import { getServerAdminClient } from "@/lib/supabase/admin";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import type { AiPersonality, AiProvider } from "@/types/database";

export interface MaskedCredentialInfo {
  provider: AiProvider;
  hasKey: boolean;
  maskedKey: string | null;
  status: "missing" | "untested" | "connected" | "invalid" | "unavailable";
  lastTestedAt: string | null;
  lastErrorCode: string | null;
}

export interface UserAiSettingsView {
  encryptionConfigured: boolean;
  preferences: {
    defaultProvider: AiProvider;
    geminiModel: string;
    nemotronModel: string;
    personality: AiPersonality;
  };
  credentials: Record<AiProvider, MaskedCredentialInfo>;
  usageSummary: {
    requestsLast30d: number;
    inputTokens: number;
    outputTokens: number;
  };
}

export async function getUserAiSettings(): Promise<UserAiSettingsView> {
  const defaultCreds: Record<AiProvider, MaskedCredentialInfo> = {
    gemini: {
      provider: "gemini",
      hasKey: false,
      maskedKey: null,
      status: "missing",
      lastTestedAt: null,
      lastErrorCode: null,
    },
    nemotron: {
      provider: "nemotron",
      hasKey: false,
      maskedKey: null,
      status: "missing",
      lastTestedAt: null,
      lastErrorCode: null,
    },
  };
  const fallback: UserAiSettingsView = {
    encryptionConfigured: isEncryptionConfigured(),
    preferences: {
      defaultProvider: "gemini",
      geminiModel: AI_PROVIDERS.gemini.defaultModel,
      nemotronModel: AI_PROVIDERS.nemotron.defaultModel,
      personality: "balanced",
    },
    credentials: defaultCreds,
    usageSummary: { requestsLast30d: 0, inputTokens: 0, outputTokens: 0 },
  };

  if (!isSupabaseConfigured()) return fallback;
  const user = await getCurrentUser();
  if (!user) return fallback;

  const supabase = await createClient();
  const admin = getServerAdminClient();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [prefsRes, credsRes, usageRes] = await Promise.all([
    supabase
      .from("user_ai_preferences")
      .select("default_provider, gemini_model, nemotron_model, personality")
      .eq("user_id", user.id)
      .maybeSingle(),
    admin
      ? admin
          .from("ai_provider_credentials")
          .select("provider, key_last4, status, last_tested_at, last_error_code")
          .eq("user_id", user.id)
      : Promise.resolve({ data: [] }),
    supabase
      .from("ai_usage_records")
      .select("input_tokens, output_tokens")
      .eq("user_id", user.id)
      .gte("created_at", since)
      .limit(500),
  ]);

  const creds = { ...defaultCreds };
  for (const row of credsRes.data ?? []) {
    creds[row.provider] = {
      provider: row.provider,
      hasKey: true,
      maskedKey: maskApiKey(row.key_last4),
      status: row.status,
      lastTestedAt: row.last_tested_at,
      lastErrorCode: row.last_error_code,
    };
  }

  const usageRows = usageRes.data ?? [];
  return {
    encryptionConfigured: fallback.encryptionConfigured,
    preferences: prefsRes.data
      ? {
          defaultProvider: prefsRes.data.default_provider,
          geminiModel: prefsRes.data.gemini_model,
          nemotronModel: prefsRes.data.nemotron_model,
          personality: prefsRes.data.personality,
        }
      : fallback.preferences,
    credentials: creds,
    usageSummary: {
      requestsLast30d: usageRows.length,
      inputTokens: usageRows.reduce((s, r) => s + r.input_tokens, 0),
      outputTokens: usageRows.reduce((s, r) => s + r.output_tokens, 0),
    },
  };
}

export const getGroupAiSettings = cache(
  async (
    groupId: string,
  ): Promise<{
    personality: AiPersonality;
    enabledInChat: boolean;
  }> => {
    const defaults = { personality: "balanced" as AiPersonality, enabledInChat: true };
    if (!isSupabaseConfigured()) return defaults;
    const supabase = await createClient();
    const { data } = await supabase
      .from("group_ai_settings")
      .select("personality, enabled_in_chat")
      .eq("group_id", groupId)
      .maybeSingle();
    if (!data) return defaults;
    return { personality: data.personality, enabledInChat: data.enabled_in_chat };
  },
);

export async function getPersonalAiConversations() {
  if (!isSupabaseConfigured()) return [];
  const user = await getCurrentUser();
  if (!user) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("ai_conversations")
    .select("id, title, outing_id, provider, model, updated_at")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(30);
  return data ?? [];
}

export async function getPersonalAiMessages(conversationId: string) {
  if (!isSupabaseConfigured()) return [];
  const user = await getCurrentUser();
  if (!user) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("ai_messages")
    .select("id, role, content, provider, model, input_tokens, output_tokens, created_at")
    .eq("conversation_id", conversationId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(60);
  return data ?? [];
}

/**
 * Loads non-dismissed AI action proposals for a conversation so confirmed ("Added")
 * state persists across reloads and rejected/dismissed proposals stay hidden.
 */
export async function getPersonalAiProposals(conversationId: string) {
  if (!isSupabaseConfigured()) return [];
  const user = await getCurrentUser();
  if (!user) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("ai_action_proposals")
    .select("id, outing_id, action_type, payload, status")
    .eq("ai_conversation_id", conversationId)
    .eq("user_id", user.id)
    .neq("status", "rejected")
    .order("created_at", { ascending: true })
    .limit(30);

  return (data ?? []).map((row) => {
    const payload = (row.payload ?? {}) as {
      title?: string;
      amount?: number;
      currency?: string;
      category?: string;
      payer_name?: string;
      missing_fields?: ("amount" | "payer")[];
    };
    return {
      id: row.id,
      outingId: row.outing_id,
      action_type: row.action_type,
      title: String(payload.title ?? "Suggested item"),
      amount: payload.amount,
      currency: payload.currency,
      category: payload.category,
      payer_name: payload.payer_name,
      missing_fields: payload.missing_fields,
      status: row.status as "proposed" | "confirmed" | "rejected",
    };
  });
}
