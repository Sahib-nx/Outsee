import { isSupabaseConfigured } from "@/lib/env";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { AttachmentKind, MessageActionType, MessageKind } from "@/types/database";

export const CHAT_PAGE_SIZE = 30;

export interface ChatAttachmentView {
  id: string;
  kind: AttachmentKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  expiresAt?: string | null;
  expired?: boolean;
  signedUrl: string | null;
}

export interface ChatReactionView {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface ChatActionLinkView {
  actionType: MessageActionType;
  targetId: string | null;
}

export interface ChatMessageView {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderName: string;
  senderAvatarUrl: string | null;
  kind: MessageKind;
  body: string | null;
  replyToId: string | null;
  replyPreview: { senderName: string; body: string } | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  isAi?: boolean;
  attachments: ChatAttachmentView[];
  reactions: ChatReactionView[];
  actionLinks: ChatActionLinkView[];
}

export interface ConversationBundle {
  conversationId: string;
  title: string;
  messages: ChatMessageView[];
  hasMore: boolean;
  oldestCursor: string | null;
  unreadCount: number;
}

export async function getConversationBundle(
  conversationId: string,
  options?: { before?: string; limit?: number },
): Promise<ConversationBundle | null> {
  if (!isSupabaseConfigured() || !isValidUuid(conversationId)) return null;
  const user = await getCurrentUser();
  if (!user) return null;

  const limit = Math.min(options?.limit ?? CHAT_PAGE_SIZE, 60);
  const supabase = await createClient();

  const [convRes, memberRes] = await Promise.all([
    supabase.from("conversations").select("id, title").eq("id", conversationId).maybeSingle(),
    supabase
      .from("conversation_members")
      .select("last_read_at")
      .eq("conversation_id", conversationId)
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  if (convRes.error || !convRes.data) return null;

  let msgQuery = supabase
    .from("messages")
    .select(
      "id, conversation_id, sender_id, kind, body, reply_to_id, metadata, edited_at, deleted_at, created_at, profiles!messages_sender_id_fkey(display_name, avatar_url)",
    )
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(limit + 1);

  if (options?.before) {
    msgQuery = msgQuery.lt("created_at", options.before);
  }

  const { data: rawMsgs, error: msgErr } = await msgQuery;
  if (msgErr || !rawMsgs) return null;

  const hasMore = rawMsgs.length > limit;
  const pageDesc = hasMore ? rawMsgs.slice(0, limit) : rawMsgs;
  const page = [...pageDesc].reverse(); // chronological order for UI
  const messageIds = page.map((m) => m.id);

  type RawAttachmentRow = {
    id: string;
    message_id: string;
    kind: AttachmentKind;
    storage_path: string;
    file_name: string;
    mime_type: string;
    size_bytes: number;
    duration_seconds: number | null;
    expires_at?: string | null;
    deleted_from_storage_at?: string | null;
  };

  // Parallel bounded fetch for attachments, reactions, action links & unread count
  const fetchAttachments = async (): Promise<{ data: RawAttachmentRow[] }> => {
    if (messageIds.length === 0) return { data: [] };
    const withExpiry = await supabase
      .from("message_attachments")
      .select(
        "id, message_id, kind, storage_path, file_name, mime_type, size_bytes, duration_seconds, expires_at, deleted_from_storage_at",
      )
      .in("message_id", messageIds);
    // Graceful fallback before migration 000008 is applied
    if (withExpiry.error?.code === "42703") {
      const legacy = await supabase
        .from("message_attachments")
        .select(
          "id, message_id, kind, storage_path, file_name, mime_type, size_bytes, duration_seconds",
        )
        .in("message_id", messageIds);
      return { data: (legacy.data ?? []) as RawAttachmentRow[] };
    }
    return { data: (withExpiry.data ?? []) as RawAttachmentRow[] };
  };

  const [attRes, reactRes, linkRes, unreadRes] = await Promise.all([
    fetchAttachments(),
    messageIds.length > 0
      ? supabase
          .from("message_reactions")
          .select("message_id, user_id, emoji")
          .in("message_id", messageIds)
      : Promise.resolve({ data: [] }),
    messageIds.length > 0
      ? supabase
          .from("message_action_links")
          .select("message_id, action_type, target_id")
          .in("message_id", messageIds)
      : Promise.resolve({ data: [] }),
    memberRes.data?.last_read_at
      ? supabase
          .from("messages")
          .select("id", { count: "exact", head: true })
          .eq("conversation_id", conversationId)
          .gt("created_at", memberRes.data.last_read_at)
          .neq("sender_id", user.id)
      : Promise.resolve({ count: 0 }),
  ]);

  // Never generate signed URLs for expired or deleted voice recordings
  const nowMs = Date.now();
  const rawAtts = attRes.data ?? [];
  const isExpiredAudio = (a: (typeof rawAtts)[number]) =>
    a.kind === "audio" &&
    (Boolean(a.deleted_from_storage_at) ||
      (typeof a.expires_at === "string" && new Date(a.expires_at).getTime() <= nowMs));

  const paths = rawAtts.filter((a) => !isExpiredAudio(a)).map((a) => a.storage_path);
  const signedMap = new Map<string, string>();
  if (paths.length > 0) {
    const { data: signed } = await supabase.storage.from("chat-media").createSignedUrls(paths, 900);
    for (const s of signed ?? []) {
      if (s.path && s.signedUrl) signedMap.set(s.path, s.signedUrl);
    }
  }

  const attByMsg = new Map<string, ChatAttachmentView[]>();
  for (const a of rawAtts) {
    const expired = isExpiredAudio(a);
    const list = attByMsg.get(a.message_id) ?? [];
    list.push({
      id: a.id,
      kind: a.kind,
      fileName: a.file_name,
      mimeType: a.mime_type,
      sizeBytes: Number(a.size_bytes),
      durationSeconds: a.duration_seconds !== null ? Number(a.duration_seconds) : null,
      expiresAt: a.expires_at ?? null,
      expired,
      signedUrl: expired ? null : (signedMap.get(a.storage_path) ?? null),
    });
    attByMsg.set(a.message_id, list);
  }

  const reactByMsg = new Map<string, ChatReactionView[]>();
  const reactCounter = new Map<string, Map<string, { count: number; mine: boolean }>>();
  for (const r of reactRes.data ?? []) {
    let emojiMap = reactCounter.get(r.message_id);
    if (!emojiMap) {
      emojiMap = new Map();
      reactCounter.set(r.message_id, emojiMap);
    }
    const curr = emojiMap.get(r.emoji) ?? { count: 0, mine: false };
    curr.count += 1;
    if (r.user_id === user.id) curr.mine = true;
    emojiMap.set(r.emoji, curr);
  }
  for (const [msgId, emojiMap] of reactCounter.entries()) {
    reactByMsg.set(
      msgId,
      Array.from(emojiMap.entries()).map(([emoji, v]) => ({
        emoji,
        count: v.count,
        reactedByMe: v.mine,
      })),
    );
  }

  const linksByMsg = new Map<string, ChatActionLinkView[]>();
  for (const l of linkRes.data ?? []) {
    const list = linksByMsg.get(l.message_id) ?? [];
    list.push({ actionType: l.action_type, targetId: l.target_id });
    linksByMsg.set(l.message_id, list);
  }

  const byId = new Map(page.map((m) => [m.id, m]));
  const messages: ChatMessageView[] = page.map((m) => {
    const sender = m.profiles as unknown as {
      display_name: string;
      avatar_url: string | null;
    } | null;
    const replyTarget = m.reply_to_id ? byId.get(m.reply_to_id) : null;
    const replySender = replyTarget?.profiles as unknown as { display_name: string } | null;

    return {
      id: m.id,
      conversationId: m.conversation_id,
      senderId: m.sender_id,
      senderName: sender?.display_name ?? "Member",
      senderAvatarUrl: sender?.avatar_url ?? null,
      kind: m.kind,
      body: m.deleted_at ? null : m.body,
      replyToId: m.reply_to_id,
      replyPreview: replyTarget
        ? {
            senderName: replySender?.display_name ?? "Member",
            body: replyTarget.deleted_at
              ? "Message deleted"
              : (
                  replyTarget.body ??
                  (replyTarget.kind === "voice" ? "Voice message" : "Attachment")
                ).slice(0, 80),
          }
        : null,
      editedAt: m.edited_at,
      deletedAt: m.deleted_at,
      createdAt: m.created_at,
      isAi: Boolean(
        m.metadata &&
        typeof m.metadata === "object" &&
        !Array.isArray(m.metadata) &&
        (m.metadata as Record<string, unknown>).is_ai === true,
      ),
      attachments: m.deleted_at ? [] : (attByMsg.get(m.id) ?? []),
      reactions: reactByMsg.get(m.id) ?? [],
      actionLinks: linksByMsg.get(m.id) ?? [],
    };
  });

  return {
    conversationId: convRes.data.id,
    title: convRes.data.title,
    messages,
    hasMore,
    oldestCursor: page[0]?.created_at ?? null,
    unreadCount: unreadRes.count ?? 0,
  };
}
