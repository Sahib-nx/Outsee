"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getConversationBundle } from "@/features/chat/queries";
import { dispatchMessageNotifications } from "@/features/notifications/server-dispatch";
import {
  classifyAttachment,
  convertMessageSchema,
  editMessageSchema,
  MAX_VOICE_DURATION_SECONDS,
  sendMessageSchema,
  toggleReactionSchema,
} from "@/features/chat/schemas";
import { toSafeErrorMessage } from "@/lib/errors";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { ActionResult } from "@/types/result";
import type { AttachmentKind } from "@/types/database";

export interface UploadedAttachmentPayload {
  messageId: string;
  createdAt: string;
  signedUrl: string | null;
  expiresAt: string | null;
  attachment: {
    id: string;
    kind: AttachmentKind;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    durationSeconds: number | null;
    expiresAt: string | null;
    signedUrl: string | null;
  };
}

export async function getOrCreateGroupConversationAction(
  groupId: string,
): Promise<ActionResult<{ conversationId: string }>> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(groupId)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_or_create_group_conversation", {
    p_group_id: groupId,
  });
  if (error || !data) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not open group chat.") };
  }
  return { ok: true, data: { conversationId: data } };
}

export async function getOrCreateOutingConversationAction(
  outingId: string,
): Promise<ActionResult<{ conversationId: string }>> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(outingId)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_or_create_outing_conversation", {
    p_outing_id: outingId,
  });
  if (error || !data) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not open outing chat.") };
  }
  return { ok: true, data: { conversationId: data } };
}

export async function loadOlderMessagesAction(conversationId: string, before: string) {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(conversationId)) return null;
  return getConversationBundle(conversationId, { before });
}

export async function sendMessageAction(input: {
  conversationId: string;
  body: string;
  replyToId?: string | null;
  clientRequestId?: string;
}): Promise<ActionResult<{ id: string; createdAt: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = sendMessageSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid message." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: parsed.data.conversationId,
      sender_id: user.id, // Never trust client-supplied sender ID
      kind: "text",
      body: parsed.data.body,
      reply_to_id: parsed.data.replyToId ?? null,
      client_request_id: parsed.data.clientRequestId ?? null,
    })
    .select("id, created_at")
    .single();

  if (error) {
    if (error.code === "23505" && parsed.data.clientRequestId) {
      const { data: existing } = await supabase
        .from("messages")
        .select("id, created_at")
        .eq("client_request_id", parsed.data.clientRequestId)
        .maybeSingle();
      if (existing) return { ok: true, data: { id: existing.id, createdAt: existing.created_at } };
    }
    return { ok: false, error: toSafeErrorMessage(error, "Could not send message.") };
  }

  after(async () => {
    await dispatchMessageNotifications({
      conversationId: parsed.data.conversationId,
      messageId: data.id,
      senderId: user.id,
      body: parsed.data.body,
      kind: "text",
      replyToId: parsed.data.replyToId ?? null,
    }).catch(() => undefined);
  });

  return { ok: true, data: { id: data.id, createdAt: data.created_at } };
}

export async function uploadChatAttachmentAction(
  formData: FormData,
): Promise<ActionResult<UploadedAttachmentPayload>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const conversationId = String(formData.get("conversationId") ?? "");
  const body = String(formData.get("body") ?? "").trim();
  const replyToId = String(formData.get("replyToId") ?? "").trim() || null;
  const rawClientReqId = String(formData.get("clientRequestId") ?? "").trim();
  const clientRequestId =
    rawClientReqId.length >= 6 && rawClientReqId.length <= 80 ? rawClientReqId : null;
  const durationRaw = Number(formData.get("durationSeconds") ?? "");
  const isVoice = formData.get("isVoice") === "true";
  const file = formData.get("file");

  if (!isValidUuid(conversationId) || !(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Select a valid file to upload." };
  }

  const info = classifyAttachment(file.type);
  if (!info) {
    return {
      ok: false,
      error:
        "Unsupported file type. Allowed: images, short MP4/WebM videos, voice audio, PDF, TXT, CSV.",
    };
  }

  if (file.size > info.maxBytes) {
    return {
      ok: false,
      error: `File exceeds the ${(info.maxBytes / (1024 * 1024)).toFixed(0)} MB limit for ${info.kind} files.`,
    };
  }

  if (isVoice && Number.isFinite(durationRaw) && durationRaw > MAX_VOICE_DURATION_SECONDS) {
    return { ok: false, error: "Voice messages must be 3 minutes or shorter." };
  }

  const supabase = await createClient();
  const safeFileName = (file.name || `${info.kind}.${info.ext}`)
    .replace(/[^\w.\- ]/g, "_")
    .slice(0, 180);
  const cleanMime = file.type.split(";")[0]?.trim() || file.type;
  const normalizedDuration = Number.isFinite(durationRaw) && durationRaw >= 0 ? durationRaw : null;

  // Idempotency guard: if a retry arrives for an already-persisted message with an attachment,
  // return it directly with a fresh signed URL instead of re-uploading or duplicating.
  if (clientRequestId) {
    const { data: existingMsg } = await supabase
      .from("messages")
      .select("id, created_at")
      .eq("conversation_id", conversationId)
      .eq("sender_id", user.id)
      .eq("client_request_id", clientRequestId)
      .maybeSingle();

    if (existingMsg) {
      const { data: existingAtt } = await supabase
        .from("message_attachments")
        .select("id, kind, storage_path, file_name, mime_type, size_bytes, duration_seconds")
        .eq("message_id", existingMsg.id)
        .limit(1)
        .maybeSingle();

      if (existingAtt) {
        const { data: existingSigned } = await supabase.storage
          .from("chat-media")
          .createSignedUrl(existingAtt.storage_path, 900);
        const signedUrl = existingSigned?.signedUrl ?? null;
        return {
          ok: true,
          data: {
            messageId: existingMsg.id,
            createdAt: existingMsg.created_at,
            signedUrl,
            expiresAt: null,
            attachment: {
              id: existingAtt.id,
              kind: existingAtt.kind,
              fileName: existingAtt.file_name,
              mimeType: existingAtt.mime_type,
              sizeBytes: Number(existingAtt.size_bytes),
              durationSeconds:
                existingAtt.duration_seconds !== null ? Number(existingAtt.duration_seconds) : null,
              expiresAt: null,
              signedUrl,
            },
          },
        };
      }
    }
  }

  const storagePath = `${conversationId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${info.ext}`;

  const { error: uploadError } = await supabase.storage
    .from("chat-media")
    .upload(storagePath, file, {
      contentType: cleanMime,
      cacheControl: "3600",
      upsert: false,
    });

  if (uploadError) {
    return { ok: false, error: toSafeErrorMessage(uploadError, "Could not upload attachment.") };
  }

  const msgKind = isVoice || info.kind === "audio" ? "voice" : "media";
  const msgResult = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: user.id,
      kind: msgKind,
      body: body || null,
      reply_to_id: replyToId && isValidUuid(replyToId) ? replyToId : null,
      client_request_id: clientRequestId,
    })
    .select("id, created_at")
    .single();

  let msg: { id: string; created_at: string } | null = msgResult.data;
  let msgError = msgResult.error;

  // Resolve concurrent retry race cleanly on unique client_request_id violation
  if (msgError?.code === "23505" && clientRequestId) {
    await supabase.storage
      .from("chat-media")
      .remove([storagePath])
      .catch(() => undefined);
    const { data: raceMsg } = await supabase
      .from("messages")
      .select("id, created_at")
      .eq("conversation_id", conversationId)
      .eq("sender_id", user.id)
      .eq("client_request_id", clientRequestId)
      .maybeSingle();
    if (raceMsg) {
      msg = raceMsg;
      msgError = null;
    }
  }

  if (msgError || !msg) {
    // Prevent orphaned storage object when message insert fails
    await supabase.storage
      .from("chat-media")
      .remove([storagePath])
      .catch(() => undefined);
    return { ok: false, error: toSafeErrorMessage(msgError, "Could not save attachment message.") };
  }

  const isAudio = isVoice || info.kind === "audio";
  // Authoritative server-side 48h expiry (also enforced by DB trigger in migration 000008)
  const serverExpiresAt = isAudio ? new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString() : null;

  let attRes = await supabase
    .from("message_attachments")
    .insert({
      message_id: msg.id,
      conversation_id: conversationId,
      kind: info.kind,
      storage_path: storagePath,
      file_name: safeFileName,
      mime_type: cleanMime,
      size_bytes: file.size,
      duration_seconds: normalizedDuration,
      expires_at: serverExpiresAt,
    })
    .select("id")
    .single();

  // Backward-compatible fallback if migration 000008 hasn't been applied yet
  if (attRes.error?.code === "42703" || attRes.error?.message?.includes("expires_at")) {
    attRes = await supabase
      .from("message_attachments")
      .insert({
        message_id: msg.id,
        conversation_id: conversationId,
        kind: info.kind,
        storage_path: storagePath,
        file_name: safeFileName,
        mime_type: cleanMime,
        size_bytes: file.size,
        duration_seconds: normalizedDuration,
      })
      .select("id")
      .single();
  }

  if (attRes.error || !attRes.data) {
    await supabase.storage
      .from("chat-media")
      .remove([storagePath])
      .catch(() => undefined);
    return { ok: false, error: toSafeErrorMessage(attRes.error, "Could not link attachment.") };
  }

  const { data: signed } = await supabase.storage
    .from("chat-media")
    .createSignedUrl(storagePath, 900);
  const signedUrl = signed?.signedUrl ?? null;

  after(async () => {
    await dispatchMessageNotifications({
      conversationId,
      messageId: msg.id,
      senderId: user.id,
      body: body || null,
      kind: msgKind,
      replyToId: replyToId && isValidUuid(replyToId) ? replyToId : null,
    }).catch(() => undefined);
  });

  return {
    ok: true,
    data: {
      messageId: msg.id,
      createdAt: msg.created_at,
      signedUrl,
      expiresAt: serverExpiresAt,
      attachment: {
        id: attRes.data.id,
        kind: info.kind,
        fileName: safeFileName,
        mimeType: cleanMime,
        sizeBytes: file.size,
        durationSeconds: normalizedDuration,
        expiresAt: serverExpiresAt,
        signedUrl,
      },
    },
  };
}

export async function editMessageAction(input: {
  messageId: string;
  conversationId: string;
  body: string;
}): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = editMessageSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid message text." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("messages")
    .update({ body: parsed.data.body, edited_at: new Date().toISOString() })
    .eq("id", parsed.data.messageId)
    .eq("conversation_id", parsed.data.conversationId)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, error: "You can only edit your own messages." };
  }
  return { ok: true, data: undefined };
}

export async function deleteMessageAction(
  messageId: string,
  conversationId: string,
): Promise<ActionResult<{ deletedStorageObjects: number }>> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(messageId) || !isValidUuid(conversationId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();

  // Verify caller owns the message before removing any Storage object or DB metadata.
  const { data: ownedMsg, error: checkError } = await supabase
    .from("messages")
    .select("id, sender_id, kind, deleted_at")
    .eq("id", messageId)
    .eq("conversation_id", conversationId)
    .maybeSingle();

  if (checkError || !ownedMsg || ownedMsg.sender_id !== user.id) {
    return { ok: false, error: "You can only delete your own messages." };
  }

  // Idempotent if already deleted
  if (ownedMsg.deleted_at) {
    return { ok: true, data: { deletedStorageObjects: 0 } };
  }

  // Collect attached storage objects strictly for this message
  const { data: attachments } = await supabase
    .from("message_attachments")
    .select("id, storage_path")
    .eq("message_id", messageId)
    .eq("conversation_id", conversationId);

  const storagePaths = (attachments ?? []).map((a) => a.storage_path).filter(Boolean);
  let deletedStorageObjects = 0;

  if (storagePaths.length > 0) {
    // Delete actual Storage objects FIRST so previously minted signed URLs immediately stop working
    const { error: storageErr } = await supabase.storage.from("chat-media").remove(storagePaths);
    const alreadyGone = storageErr && /not\s*found|no such object/i.test(storageErr.message ?? "");

    if (storageErr && !alreadyGone) {
      return {
        ok: false,
        error: toSafeErrorMessage(
          storageErr,
          "Could not delete the audio/media file. Please retry.",
        ),
      };
    }
    deletedStorageObjects = storagePaths.length;

    // Remove attachment metadata rows once storage objects are deleted
    await supabase
      .from("message_attachments")
      .delete()
      .eq("message_id", messageId)
      .eq("conversation_id", conversationId);
  }

  const { data, error } = await supabase
    .from("messages")
    .update({ body: null, deleted_at: new Date().toISOString() })
    .eq("id", messageId)
    .eq("conversation_id", conversationId)
    .eq("sender_id", user.id)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, error: "You can only delete your own messages." };
  }
  return { ok: true, data: { deletedStorageObjects } };
}

export async function toggleReactionAction(input: {
  messageId: string;
  conversationId: string;
  emoji: string;
}): Promise<ActionResult<{ added: boolean }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = toggleReactionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid reaction." };

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("message_reactions")
    .select("id")
    .eq("message_id", parsed.data.messageId)
    .eq("user_id", user.id)
    .eq("emoji", parsed.data.emoji)
    .maybeSingle();

  if (existing) {
    await supabase.from("message_reactions").delete().eq("id", existing.id);
    return { ok: true, data: { added: false } };
  }

  const { error } = await supabase.from("message_reactions").insert({
    message_id: parsed.data.messageId,
    conversation_id: parsed.data.conversationId,
    user_id: user.id,
    emoji: parsed.data.emoji,
  });

  if (error) return { ok: false, error: toSafeErrorMessage(error, "Could not add reaction.") };
  return { ok: true, data: { added: true } };
}

export async function markConversationReadAction(conversationId: string): Promise<void> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(conversationId)) return;
  const supabase = await createClient();
  await supabase.rpc("mark_conversation_read", { p_conversation_id: conversationId });
}

/**
 * Explicitly confirmed Message-to-Action conversion.
 * Reuses existing Phase 3 tables and records origin in message_action_links.
 * NEVER auto-creates financial transactions (expense_draft opens Expenses tab instead).
 */
export async function convertMessageToAction(input: {
  messageId: string;
  conversationId: string;
  outingId: string;
  actionType: "checklist_item" | "equipment_item" | "food_item" | "task" | "expense_draft";
  title: string;
  category?: string;
  quantity?: number;
  targetId?: string | null;
}): Promise<ActionResult<{ redirectTab: string; message: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = convertMessageSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Please check the action details." };

  const supabase = await createClient();

  // Check duplicate conversion first
  const { data: existingLink } = await supabase
    .from("message_action_links")
    .select("id")
    .eq("message_id", parsed.data.messageId)
    .eq("action_type", parsed.data.actionType)
    .maybeSingle();

  if (existingLink) {
    return { ok: false, error: "This message was already converted into that action." };
  }

  let targetId: string | null =
    input.targetId && isValidUuid(input.targetId) ? input.targetId : null;
  let redirectTab = "overview";
  let successMsg = "Action created.";

  if (parsed.data.actionType === "expense_draft") {
    // Safety rule: never auto-create financial transactions from chat messages.
    // When called after confirmed recordExpenseAction, targetId holds the persisted expense ID.
    redirectTab = "expenses";
    successMsg = targetId
      ? "Expense added and linked to this message."
      : "Expense draft linked. Confirm payers & split in the Expenses tab.";
  } else if (parsed.data.actionType === "equipment_item") {
    const { data, error } = await supabase
      .from("outing_equipment_items")
      .insert({
        outing_id: parsed.data.outingId,
        name: parsed.data.title,
        quantity: parsed.data.quantity ?? 1,
        scope: "shared",
        status: "assigned",
        assigned_to: user.id,
        notes: "Added from chat message",
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !data)
      return { ok: false, error: toSafeErrorMessage(error, "Could not add equipment.") };
    targetId = data.id;
    redirectTab = "equipment";
    successMsg = "Added to Equipment.";
  } else if (parsed.data.actionType === "food_item") {
    const { data, error } = await supabase
      .from("outing_food_items")
      .insert({
        outing_id: parsed.data.outingId,
        name: parsed.data.title,
        category: "supplies",
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !data) {
      return {
        ok: false,
        error:
          error?.code === "23505"
            ? "That item is already on the food & supplies list."
            : toSafeErrorMessage(error, "Could not add food item."),
      };
    }
    targetId = data.id;
    redirectTab = "food";
    successMsg = "Added to Food & Supplies.";
  } else if (parsed.data.actionType === "task") {
    const { data, error } = await supabase
      .from("outing_tasks")
      .insert({
        outing_id: parsed.data.outingId,
        title: parsed.data.title,
        priority: "medium",
        status: "pending",
        description: "Created from chat message",
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !data)
      return { ok: false, error: toSafeErrorMessage(error, "Could not create task.") };
    targetId = data.id;
    redirectTab = "tasks";
    successMsg = "Added to Tasks.";
  } else if (parsed.data.actionType === "checklist_item") {
    // Reuse first checklist on this outing or create a default "Preparation" checklist
    let checklistId: string | null = null;
    const { data: lists } = await supabase
      .from("outing_checklists")
      .select("id")
      .eq("outing_id", parsed.data.outingId)
      .order("created_at", { ascending: true })
      .limit(1);
    if (lists && lists[0]) {
      checklistId = lists[0].id;
    } else {
      const { data: created } = await supabase
        .from("outing_checklists")
        .insert({
          outing_id: parsed.data.outingId,
          title: "Preparation Checklist",
          created_by: user.id,
        })
        .select("id")
        .single();
      checklistId = created?.id ?? null;
    }
    if (!checklistId) return { ok: false, error: "Could not access checklist." };
    const { data, error } = await supabase
      .from("outing_checklist_items")
      .insert({
        checklist_id: checklistId,
        outing_id: parsed.data.outingId,
        label: parsed.data.title,
        category: "essentials",
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !data) {
      return {
        ok: false,
        error:
          error?.code === "23505"
            ? "That item is already on the checklist."
            : toSafeErrorMessage(error, "Could not add checklist item."),
      };
    }
    targetId = data.id;
    redirectTab = "checklists";
    successMsg = "Added to Checklist.";
  }

  await supabase.from("message_action_links").insert({
    message_id: parsed.data.messageId,
    conversation_id: parsed.data.conversationId,
    outing_id: parsed.data.outingId,
    action_type: parsed.data.actionType,
    target_id: targetId,
    created_by: user.id,
  });

  revalidatePath(`/outings/${parsed.data.outingId}`);
  return { ok: true, data: { redirectTab, message: successMsg } };
}
