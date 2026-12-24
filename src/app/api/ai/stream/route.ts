import { z } from "zod";
import { AI_LIMITS, buildSystemPrompt } from "@/lib/ai/constants";
import { buildScopedOutingContext } from "@/lib/ai/context-builder";
import { decryptApiKey } from "@/lib/ai/crypto";
import { parseActionProposal } from "@/lib/ai/proposals";
import { getAiProviderAdapter } from "@/lib/ai/providers";
import { checkAiRateLimit, recordAiUsage } from "@/lib/ai/rate-limit";
import { AiProviderError } from "@/lib/ai/types";
import { getServerAdminClient } from "@/lib/supabase/admin";
import { createClient, getCurrentUser } from "@/lib/supabase/server";

const streamRequestSchema = z.object({
  prompt: z.string().trim().min(1).max(AI_LIMITS.maxInputChars),
  provider: z.enum(["gemini", "nemotron"]).optional(),
  model: z.string().trim().min(2).max(120).optional(),
  personality: z.enum(["playful", "funny", "respectful", "serious", "balanced"]).optional(),
  aiConversationId: z.string().uuid().optional().nullable(),
  outingId: z.string().uuid().optional().nullable(),
  groupConversationId: z.string().uuid().optional().nullable(),
  mode: z.enum(["personal", "group"]).default("personal"),
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return Response.json({ error: "Authentication required." }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = streamRequestSchema.safeParse(json);
  if (!parsed.success) {
    return Response.json({ error: "Invalid AI request payload." }, { status: 400 });
  }

  const rate = await checkAiRateLimit(user.id, "request");
  if (!rate.allowed) {
    return Response.json(
      { error: "Hourly AI request limit reached (20 per hour). Please try again soon." },
      { status: 429 },
    );
  }

  const admin = getServerAdminClient();
  const supabase = await createClient();
  if (!admin) {
    return Response.json({ error: "Server AI storage is not configured." }, { status: 503 });
  }

  const { data: prefs } = await supabase
    .from("user_ai_preferences")
    .select("default_provider, gemini_model, nemotron_model, personality")
    .eq("user_id", user.id)
    .maybeSingle();

  const provider = parsed.data.provider ?? prefs?.default_provider ?? "gemini";
  const model =
    parsed.data.model ??
    (provider === "gemini"
      ? (prefs?.gemini_model ?? "gemini-3.5-flash-lite")
      : (prefs?.nemotron_model ?? "nvidia/nemotron-3.5-lightning-30b-a3b"));
  let personality = parsed.data.personality ?? prefs?.personality ?? "balanced";

  // Enforce group AI settings separately from personal preferences when mode === "group"
  if (parsed.data.mode === "group") {
    if (!parsed.data.groupConversationId) {
      return Response.json(
        { error: "Group conversation ID is required for group AI requests." },
        { status: 400 },
      );
    }

    const { data: conv } = await supabase
      .from("conversations")
      .select("id, group_id")
      .eq("id", parsed.data.groupConversationId)
      .maybeSingle();

    if (!conv) {
      return Response.json(
        { error: "You do not have access to this conversation." },
        { status: 403 },
      );
    }

    const { data: groupAi } = await supabase
      .from("group_ai_settings")
      .select("personality, enabled_in_chat")
      .eq("group_id", conv.group_id)
      .maybeSingle();

    if (groupAi && !groupAi.enabled_in_chat) {
      return Response.json(
        {
          errorCode: "group_ai_disabled",
          error: "AI Companion is disabled for this group by a group admin.",
        },
        { status: 403 },
      );
    }

    // Group personality overrides personal preference inside group conversations
    personality = groupAi?.personality ?? "balanced";
  }

  // Validate personal conversation ownership server-side before reading/writing messages
  if (parsed.data.mode === "personal" && parsed.data.aiConversationId) {
    const { data: existingConv } = await supabase
      .from("ai_conversations")
      .select("id")
      .eq("id", parsed.data.aiConversationId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (!existingConv) {
      return Response.json(
        { error: "AI conversation not found or not accessible." },
        { status: 403 },
      );
    }
  }

  const { data: cred } = await admin
    .from("ai_provider_credentials")
    .select("key_ciphertext, key_iv, key_auth_tag")
    .eq("user_id", user.id)
    .eq("provider", provider)
    .maybeSingle();

  if (!cred) {
    return Response.json(
      {
        errorCode: "missing_key",
        error: `No ${provider === "gemini" ? "Gemini" : "NVIDIA Nemotron"} API key saved. Add your key in AI Settings.`,
      },
      { status: 400 },
    );
  }

  let apiKey: string;
  try {
    apiKey = decryptApiKey({
      ciphertext: cred.key_ciphertext,
      iv: cred.key_iv,
      authTag: cred.key_auth_tag,
    });
  } catch {
    return Response.json(
      { error: "Could not decrypt stored API key. Please re-save your key or contact support." },
      { status: 500 },
    );
  }

  // Ensure/create personal AI conversation when in personal mode
  let convId = parsed.data.aiConversationId ?? null;
  if (parsed.data.mode === "personal") {
    if (!convId) {
      const { data: created } = await supabase
        .from("ai_conversations")
        .insert({
          user_id: user.id,
          title: parsed.data.prompt.slice(0, 60),
          outing_id: parsed.data.outingId ?? null,
          provider,
          model,
        })
        .select("id")
        .single();
      convId = created?.id ?? null;
    }
    if (convId) {
      const { error: msgErr } = await supabase.from("ai_messages").insert({
        conversation_id: convId,
        user_id: user.id,
        role: "user",
        content: parsed.data.prompt,
      });
      if (msgErr) {
        return Response.json(
          { error: "Could not save message to this conversation." },
          { status: 403 },
        );
      }
    }
  }

  // Load bounded history & permission-checked outing/chat context
  const [historyRows, contextText] = await Promise.all([
    convId && parsed.data.mode === "personal"
      ? supabase
          .from("ai_messages")
          .select("role, content")
          .eq("conversation_id", convId)
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(AI_LIMITS.maxHistoryMessages)
      : Promise.resolve({ data: [] }),
    buildScopedOutingContext({
      outingId: parsed.data.outingId,
      conversationId: parsed.data.groupConversationId,
    }),
  ]);

  const history = [...(historyRows.data ?? [])]
    .reverse()
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));
  if (history.length === 0 || history[history.length - 1]?.content !== parsed.data.prompt) {
    history.push({ role: "user", content: parsed.data.prompt });
  }

  const systemPrompt = buildSystemPrompt(personality, contextText);
  const adapter = getAiProviderAdapter(provider);
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), AI_LIMITS.requestTimeoutMs);
  const onReqAbort = () => timeoutController.abort();
  req.signal.addEventListener("abort", onReqAbort, { once: true });

  const startMs = Date.now();
  let streamRes;
  try {
    streamRes = await adapter.streamChat({
      apiKey,
      model,
      systemPrompt,
      messages: history,
      maxOutputTokens: AI_LIMITS.maxOutputTokens,
      signal: timeoutController.signal,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    req.signal.removeEventListener("abort", onReqAbort);
    const code = err instanceof AiProviderError ? err.code : "unknown";
    const msg =
      err instanceof AiProviderError ? err.message : "The selected AI provider failed to respond.";
    await recordAiUsage({
      userId: user.id,
      provider,
      model,
      contextType: parsed.data.mode,
      latencyMs: Date.now() - startMs,
      status: code === "timeout" ? "timeout" : code === "rate_limited" ? "rate_limited" : "error",
      errorCode: code,
    });
    // Never silently fall back to another provider
    return Response.json({ error: msg, errorCode: code, provider }, { status: 502 });
  }

  const encoder = new TextEncoder();
  const outStream = new ReadableStream({
    async start(controller) {
      let fullText = "";
      const reader = streamRes.stream.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          fullText += value;
          controller.enqueue(encoder.encode(value));
        }

        const usage = await streamRes.usagePromise;
        const { cleanText, proposal } = parseActionProposal(fullText);

        let proposalId: string | null = null;
        if (proposal && parsed.data.outingId) {
          const { data: savedProp } = await supabase
            .from("ai_action_proposals")
            .insert({
              user_id: user.id,
              outing_id: parsed.data.outingId,
              ai_conversation_id: convId,
              action_type: proposal.action_type,
              payload: proposal,
              status: "proposed",
            })
            .select("id")
            .single();
          proposalId = savedProp?.id ?? null;
        }

        if (parsed.data.mode === "personal" && convId) {
          await supabase.from("ai_messages").insert({
            conversation_id: convId,
            user_id: user.id,
            role: "assistant",
            content: cleanText,
            provider,
            model,
            input_tokens: usage.inputTokens,
            output_tokens: usage.outputTokens,
          });
        } else if (parsed.data.mode === "group" && parsed.data.groupConversationId) {
          // Insert distinguishable AI Companion message into the existing Phase 4 chat
          await supabase.from("messages").insert({
            conversation_id: parsed.data.groupConversationId,
            sender_id: user.id,
            kind: "text",
            body: cleanText.slice(0, 4000),
            metadata: {
              is_ai: true,
              provider,
              model,
              personality,
              requested_by: user.id,
            },
          });
        }

        await recordAiUsage({
          userId: user.id,
          provider,
          model,
          contextType: parsed.data.mode,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          latencyMs: Date.now() - startMs,
          status: "ok",
        });

        // Append lightweight metadata marker for client to pick up conversationId / proposal
        const meta = JSON.stringify({ conversationId: convId, proposalId, proposal });
        controller.enqueue(encoder.encode(`\n\n<!--OUTSEE_META:${meta}-->`));
        controller.close();
      } catch (err) {
        await recordAiUsage({
          userId: user.id,
          provider,
          model,
          contextType: parsed.data.mode,
          latencyMs: Date.now() - startMs,
          status: "error",
          errorCode: err instanceof Error ? err.name : "stream_error",
        });
        controller.error(err);
      } finally {
        clearTimeout(timeoutId);
        req.signal.removeEventListener("abort", onReqAbort);
      }
    },
  });

  return new Response(outStream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Outsee-Provider": provider,
      "X-Outsee-Model": model,
    },
  });
}
