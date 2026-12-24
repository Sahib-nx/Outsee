"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import {
  ArrowDown,
  FileText,
  Loader2,
  Mic,
  Paperclip,
  Pencil,
  Reply,
  RotateCcw,
  Send,
  Smile,
  Sparkles,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import {
  deleteMessageAction,
  editMessageAction,
  loadOlderMessagesAction,
  markConversationReadAction,
  sendMessageAction,
  toggleReactionAction,
  uploadChatAttachmentAction,
} from "@/features/chat/actions";
import {
  computePreservedScrollTop,
  isNearBottom,
  mergeIncomingRealtimeMessage,
  prependOlderMessages,
  reconcileOptimisticMessage,
} from "@/features/chat/chat-state";
import { suggestActionFromMessage } from "@/features/chat/action-suggestions";
import { ActionConvertDialog } from "@/features/chat/components/action-convert-dialog";
import { AudioPlayer } from "@/features/chat/components/audio-player";
import { HoldToDeleteButton } from "@/features/chat/components/hold-to-delete-button";
import type { ChatMessageView, ConversationBundle } from "@/features/chat/queries";
import { ALLOWED_REACTION_EMOJIS, classifyAttachment } from "@/features/chat/schemas";
import type { PlanningMemberOption } from "@/features/planning/queries";
import { createClient } from "@/lib/supabase/client";
import { formatRelativeTime } from "@/lib/utils";

// Lazy-load MediaRecorder UI & emoji picker so initial chat bundle stays tiny
const VoiceRecorder = dynamic(
  () => import("@/features/chat/components/voice-recorder").then((m) => m.VoiceRecorder),
  { ssr: false },
);

const LazyEmojiPicker = dynamic(
  () => import("@/components/ui/emoji-picker").then((m) => m.EmojiPicker),
  { ssr: false },
);

interface LocalMessage extends ChatMessageView {
  clientRequestId?: string | null;
  deliveryStatus?: "sending" | "uploading" | "sent" | "failed";
}

interface PendingUploadRecord {
  file: File;
  blobUrl: string;
  isVoice: boolean;
  duration?: number;
  replyToId: string | null;
}

interface ChatRoomProps {
  initial: ConversationBundle;
  currentUserId: string;
  currentUserName: string;
  outingId?: string;
  aiEnabledInChat?: boolean;
  members?: PlanningMemberOption[];
}

export function ChatRoom({
  initial,
  currentUserId,
  currentUserName,
  outingId,
  aiEnabledInChat = true,
  members = [],
}: ChatRoomProps) {
  const [messages, setMessages] = React.useState<LocalMessage[]>(initial.messages);
  const [hasMore, setHasMore] = React.useState(initial.hasMore);
  const [oldestCursor, setOldestCursor] = React.useState<string | null>(initial.oldestCursor);
  const [loadingOlder, setLoadingOlder] = React.useState(false);

  const [draft, setDraft] = React.useState("");
  const [replyTo, setReplyTo] = React.useState<LocalMessage | null>(null);
  const [editingMsg, setEditingMsg] = React.useState<LocalMessage | null>(null);
  const [showVoice, setShowVoice] = React.useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [chatError, setChatError] = React.useState<string | null>(null);
  const [connected, setConnected] = React.useState(true);
  const [onlineCount, setOnlineCount] = React.useState(1);
  const [typingUsers, setTypingUsers] = React.useState<string[]>([]);
  const [showJumpLatest, setShowJumpLatest] = React.useState(false);
  const [unreadWhileScrolledUp, setUnreadWhileScrolledUp] = React.useState(0);
  const [convertTarget, setConvertTarget] = React.useState<LocalMessage | null>(null);
  const [askingAi, setAskingAi] = React.useState(false);
  const [deletingIds, setDeletingIds] = React.useState<Set<string>>(() => new Set());

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const bottomSentinelRef = React.useRef<HTMLDivElement>(null);
  const isNearBottomRef = React.useRef(true);
  const pendingScrollRef = React.useRef<"auto" | "smooth" | null>("auto");
  const seenTailIdRef = React.useRef<string | null>(
    initial.messages[initial.messages.length - 1]?.id ?? null,
  );
  const seenClientReqIdsRef = React.useRef<Set<string>>(new Set());
  const scrollRestoreRef = React.useRef<{ prevScrollHeight: number; prevScrollTop: number } | null>(
    null,
  );
  const pendingUploadsRef = React.useRef<Map<string, PendingUploadRecord>>(new Map());
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const composerInputRef = React.useRef<HTMLInputElement>(null);
  const channelRef = React.useRef<ReturnType<ReturnType<typeof createClient>["channel"]> | null>(
    null,
  );
  const typingTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollToBottomNow = React.useCallback((smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const behavior: ScrollBehavior = smooth && !prefersReduced ? "smooth" : "auto";
    // Scroll ONLY the internal message container so outer document/composer never shift behind MobileBottomNav.
    if (typeof el.scrollTo === "function") {
      el.scrollTo({ top: el.scrollHeight, behavior });
    } else {
      el.scrollTop = el.scrollHeight;
    }
    isNearBottomRef.current = true;
    setShowJumpLatest(false);
    setUnreadWhileScrolledUp(0);
  }, []);

  // Scroll immediately after React commits message updates (never before DOM paint).
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    if (scrollRestoreRef.current) {
      const { prevScrollHeight, prevScrollTop } = scrollRestoreRef.current;
      el.scrollTop = computePreservedScrollTop(prevScrollHeight, prevScrollTop, el.scrollHeight);
      scrollRestoreRef.current = null;
      return;
    }

    if (pendingScrollRef.current) {
      const mode = pendingScrollRef.current;
      pendingScrollRef.current = null;
      scrollToBottomNow(mode === "smooth");
      seenTailIdRef.current = messages[messages.length - 1]?.id ?? null;
      return;
    }

    const tail = messages[messages.length - 1];
    if (tail && tail.id !== seenTailIdRef.current) {
      const isReconciledOwnReq = Boolean(
        tail.clientRequestId && seenClientReqIdsRef.current.has(tail.clientRequestId),
      );
      seenTailIdRef.current = tail.id;
      if (tail.clientRequestId) {
        seenClientReqIdsRef.current.add(tail.clientRequestId);
      }

      if (isReconciledOwnReq) {
        // Optimistic message already triggered scrolling when created; keep view near bottom if still there.
        if (isNearBottomRef.current) {
          scrollToBottomNow(false);
        }
        return;
      }

      if (tail.senderId === currentUserId || isNearBottomRef.current) {
        scrollToBottomNow(true);
      } else {
        setUnreadWhileScrolledUp((c) => c + 1);
      }
    }
  }, [messages, currentUserId, scrollToBottomNow]);

  React.useEffect(() => {
    void markConversationReadAction(initial.conversationId);
  }, [initial.conversationId]);

  React.useEffect(() => {
    const uploads = pendingUploadsRef.current;
    return () => {
      for (const rec of uploads.values()) {
        URL.revokeObjectURL(rec.blobUrl);
      }
      uploads.clear();
    };
  }, []);

  // Single Supabase Realtime channel per active conversation (messages + reactions + typing + presence)
  React.useEffect(() => {
    let active = true;
    let supabase;
    try {
      supabase = createClient();
    } catch {
      return;
    }

    const channel = supabase
      .channel(`conv:${initial.conversationId}`, {
        config: { presence: { key: currentUserId } },
      })
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${initial.conversationId}`,
        },
        (payload) => {
          if (!active) return;
          const row = payload.new as {
            id: string;
            conversation_id: string;
            sender_id: string | null;
            kind: ChatMessageView["kind"];
            body: string | null;
            reply_to_id: string | null;
            client_request_id?: string | null;
            edited_at: string | null;
            deleted_at: string | null;
            created_at: string;
          };
          const incoming: LocalMessage = {
            id: row.id,
            clientRequestId: row.client_request_id ?? null,
            conversationId: row.conversation_id,
            senderId: row.sender_id,
            senderName: row.sender_id === currentUserId ? currentUserName : "Member",
            senderAvatarUrl: null,
            kind: row.kind,
            body: row.deleted_at ? null : row.body,
            replyToId: row.reply_to_id,
            replyPreview: null,
            editedAt: row.edited_at,
            deletedAt: row.deleted_at,
            createdAt: row.created_at,
            attachments: [],
            reactions: [],
            actionLinks: [],
            deliveryStatus: "sent",
          };

          setMessages((prev) => mergeIncomingRealtimeMessage(prev, incoming).messages);

          if (row.sender_id !== currentUserId) {
            void markConversationReadAction(initial.conversationId);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${initial.conversationId}`,
        },
        (payload) => {
          if (!active) return;
          const row = payload.new as {
            id: string;
            body: string | null;
            edited_at: string | null;
            deleted_at: string | null;
          };
          setMessages((prev) =>
            prev.map((m) =>
              m.id === row.id
                ? {
                    ...m,
                    body: row.deleted_at ? null : row.body,
                    editedAt: row.edited_at,
                    deletedAt: row.deleted_at,
                    attachments: row.deleted_at ? [] : m.attachments,
                  }
                : m,
            ),
          );
        },
      )
      .on("broadcast", { event: "typing" }, (payload) => {
        if (!active) return;
        const name = String((payload.payload as { name?: string })?.name ?? "");
        const uid = String((payload.payload as { userId?: string })?.userId ?? "");
        if (!name || uid === currentUserId) return;
        setTypingUsers((prev) => (prev.includes(name) ? prev : [...prev, name]));
        setTimeout(() => {
          setTypingUsers((prev) => prev.filter((n) => n !== name));
        }, 2500);
      })
      .on("presence", { event: "sync" }, () => {
        if (!active) return;
        const state = channel.presenceState();
        setOnlineCount(Math.max(1, Object.keys(state).length));
      })
      .subscribe((status) => {
        if (!active) return;
        setConnected(status === "SUBSCRIBED");
        if (status === "SUBSCRIBED") {
          void channel.track({ name: currentUserName });
        }
      });

    channelRef.current = channel;
    return () => {
      active = false;
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [initial.conversationId, currentUserId, currentUserName]);

  const emitTyping = () => {
    if (typingTimeoutRef.current) return;
    void channelRef.current?.send({
      type: "broadcast",
      event: "typing",
      payload: { userId: currentUserId, name: currentUserName },
    });
    typingTimeoutRef.current = setTimeout(() => {
      typingTimeoutRef.current = null;
    }, 1500);
  };

  const handleLoadOlder = async () => {
    if (!oldestCursor || loadingOlder) return;
    const el = scrollRef.current;
    if (el) {
      scrollRestoreRef.current = {
        prevScrollHeight: el.scrollHeight,
        prevScrollTop: el.scrollTop,
      };
    }
    setLoadingOlder(true);
    const older = await loadOlderMessagesAction(initial.conversationId, oldestCursor);
    setLoadingOlder(false);
    if (!older) {
      scrollRestoreRef.current = null;
      return;
    }
    setMessages((prev) => prependOlderMessages(prev, older.messages));
    setHasMore(older.hasMore);
    setOldestCursor(older.oldestCursor);
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setChatError(null);

    if (editingMsg) {
      const res = await editMessageAction({
        messageId: editingMsg.id,
        conversationId: initial.conversationId,
        body: text,
      });
      if (!res.ok) {
        setChatError(res.error);
        return;
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === editingMsg.id ? { ...m, body: text, editedAt: new Date().toISOString() } : m,
        ),
      );
      setEditingMsg(null);
      setDraft("");
      return;
    }

    const tempId = `temp-${crypto.randomUUID()}`;
    const optimistic: LocalMessage = {
      id: tempId,
      clientRequestId: tempId,
      conversationId: initial.conversationId,
      senderId: currentUserId,
      senderName: currentUserName,
      senderAvatarUrl: null,
      kind: "text",
      body: text,
      replyToId: replyTo?.id ?? null,
      replyPreview: replyTo
        ? { senderName: replyTo.senderName, body: (replyTo.body ?? "Attachment").slice(0, 80) }
        : null,
      editedAt: null,
      deletedAt: null,
      createdAt: new Date().toISOString(),
      attachments: [],
      reactions: [],
      actionLinks: [],
      deliveryStatus: "sending",
    };

    const replyId = replyTo?.id ?? null;
    seenClientReqIdsRef.current.add(tempId);
    pendingScrollRef.current = "smooth";
    setMessages((prev) => [...prev, optimistic]);
    setDraft("");
    setReplyTo(null);

    const res = await sendMessageAction({
      conversationId: initial.conversationId,
      body: text,
      replyToId: replyId,
      clientRequestId: tempId,
    });

    if (!res.ok) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId || m.clientRequestId === tempId ? { ...m, deliveryStatus: "failed" } : m,
        ),
      );
      setChatError(res.error);
      return;
    }

    setMessages((prev) =>
      reconcileOptimisticMessage(prev, tempId, {
        ...optimistic,
        id: res.data.id,
        createdAt: res.data.createdAt,
        deliveryStatus: "sent",
      }),
    );
  };

  const runAttachmentUpload = async (
    tempId: string,
    optimisticBase: LocalMessage,
    record: PendingUploadRecord,
  ): Promise<boolean> => {
    setUploading(true);
    const toastId = toast.loading(record.isVoice ? "Uploading voice message…" : "Uploading file…", {
      id: `upload-${tempId}`,
    });

    const fd = new FormData();
    fd.set("conversationId", initial.conversationId);
    fd.set("file", record.file);
    fd.set("clientRequestId", tempId);
    if (record.replyToId) fd.set("replyToId", record.replyToId);
    if (record.isVoice) {
      fd.set("isVoice", "true");
      fd.set("durationSeconds", String(record.duration ?? 0));
    }

    const res = await uploadChatAttachmentAction(fd);
    setUploading(false);

    if (!res.ok) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId || m.clientRequestId === tempId ? { ...m, deliveryStatus: "failed" } : m,
        ),
      );
      setChatError(res.error);
      toast.error(res.error, { id: toastId });
      return false;
    }

    const persisted: LocalMessage = {
      ...optimisticBase,
      id: res.data.messageId,
      clientRequestId: tempId,
      createdAt: res.data.createdAt,
      deliveryStatus: "sent",
      attachments: [
        {
          id: res.data.attachment.id,
          kind: res.data.attachment.kind,
          fileName: res.data.attachment.fileName,
          mimeType: res.data.attachment.mimeType,
          sizeBytes: res.data.attachment.sizeBytes,
          durationSeconds: res.data.attachment.durationSeconds,
          expiresAt: res.data.attachment.expiresAt,
          // Fall back to local blob URL only if signed URL wasn't minted immediately
          signedUrl: res.data.attachment.signedUrl ?? record.blobUrl,
        },
      ],
    };

    setMessages((prev) => reconcileOptimisticMessage(prev, tempId, persisted));
    if (res.data.attachment.signedUrl) {
      URL.revokeObjectURL(record.blobUrl);
    }
    pendingUploadsRef.current.delete(tempId);

    toast.success(
      record.isVoice ? "Voice message sent (expires in 48h)." : "Attachment uploaded.",
      { id: toastId },
    );
    return true;
  };

  const handleCancelFailedMessage = (msg: LocalMessage) => {
    const key = msg.clientRequestId ?? msg.id;
    const rec = pendingUploadsRef.current.get(key);
    if (rec) {
      URL.revokeObjectURL(rec.blobUrl);
      pendingUploadsRef.current.delete(key);
    }
    setMessages((prev) => prev.filter((m) => m.id !== msg.id));
  };

  const handleRetry = async (failed: LocalMessage) => {
    const key = failed.clientRequestId ?? failed.id;
    const pendingUpload = pendingUploadsRef.current.get(key);

    if (pendingUpload) {
      setChatError(null);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === failed.id || m.clientRequestId === key
            ? { ...m, deliveryStatus: "uploading" }
            : m,
        ),
      );
      await runAttachmentUpload(key, failed, pendingUpload);
      return;
    }

    if (!failed.body) return;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === failed.id || m.clientRequestId === key ? { ...m, deliveryStatus: "sending" } : m,
      ),
    );
    const res = await sendMessageAction({
      conversationId: initial.conversationId,
      body: failed.body,
      replyToId: failed.replyToId,
      clientRequestId: key,
    });
    if (!res.ok) {
      setMessages((prev) =>
        prev.map((m) => (m.id === failed.id ? { ...m, deliveryStatus: "failed" } : m)),
      );
      return;
    }
    setMessages((prev) =>
      reconcileOptimisticMessage(prev, key, {
        ...failed,
        id: res.data.id,
        createdAt: res.data.createdAt,
        deliveryStatus: "sent",
      }),
    );
  };

  const handleUploadFile = async (
    file: File,
    opts?: { isVoice?: boolean; duration?: number },
  ): Promise<boolean> => {
    setChatError(null);
    const info = classifyAttachment(file.type);
    const isVoice = Boolean(opts?.isVoice || info?.kind === "audio");
    const tempId = `temp-${crypto.randomUUID()}`;
    const blobUrl = URL.createObjectURL(file);
    const replyId = replyTo?.id ?? null;

    const record: PendingUploadRecord = {
      file,
      blobUrl,
      isVoice,
      duration: opts?.duration,
      replyToId: replyId,
    };
    pendingUploadsRef.current.set(tempId, record);

    const optimistic: LocalMessage = {
      id: tempId,
      clientRequestId: tempId,
      conversationId: initial.conversationId,
      senderId: currentUserId,
      senderName: currentUserName,
      senderAvatarUrl: null,
      kind: isVoice ? "voice" : "media",
      body: null,
      replyToId: replyId,
      replyPreview: replyTo
        ? { senderName: replyTo.senderName, body: (replyTo.body ?? "Attachment").slice(0, 80) }
        : null,
      editedAt: null,
      deletedAt: null,
      createdAt: new Date().toISOString(),
      attachments: [
        {
          id: `att-${tempId}`,
          kind: info?.kind ?? (isVoice ? "audio" : "document"),
          fileName: file.name || (isVoice ? "voice-message.webm" : "attachment"),
          mimeType: file.type.split(";")[0]?.trim() || file.type,
          sizeBytes: file.size,
          durationSeconds: opts?.duration ?? null,
          expiresAt: null,
          signedUrl: blobUrl,
        },
      ],
      reactions: [],
      actionLinks: [],
      deliveryStatus: "uploading",
    };

    setReplyTo(null);
    seenClientReqIdsRef.current.add(tempId);
    pendingScrollRef.current = "smooth";
    setMessages((prev) => [...prev, optimistic]);

    return runAttachmentUpload(tempId, optimistic, record);
  };

  const handleInsertEmoji = (emoji: string) => {
    const input = composerInputRef.current;
    if (!input) {
      setDraft((prev) => `${prev}${emoji}`);
      return;
    }
    const start = input.selectionStart ?? draft.length;
    const end = input.selectionEnd ?? draft.length;
    const next = `${draft.slice(0, start)}${emoji}${draft.slice(end)}`;
    setDraft(next);
    requestAnimationFrame(() => {
      input.focus();
      const cursor = start + emoji.length;
      input.setSelectionRange(cursor, cursor);
    });
  };

  const handleAskAi = async () => {
    const question =
      draft.trim() || "Summarize our recent discussion, decisions, and pending items.";
    if (askingAi) return;
    setChatError(null);
    setAskingAi(true);
    setDraft("");
    try {
      const res = await fetch("/api/ai/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: question,
          mode: "group",
          outingId: outingId ?? null,
          groupConversationId: initial.conversationId,
        }),
        signal: AbortSignal.timeout(35_000),
      });
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        setChatError(err?.error ?? "AI Companion failed to respond.");
        setDraft(question);
        return;
      }

      // Read incrementally so stream errors / empty responses never masquerade as success
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let accumulated = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        accumulated += decoder.decode(value, { stream: true });
      }
      const errMatch = accumulated.match(/<!--OUTSEE_ERROR:([\s\S]*?)-->/);
      if (errMatch?.[1]) {
        const parsedErr = JSON.parse(errMatch[1]) as { error?: string };
        setChatError(parsedErr.error ?? "AI Companion returned an error. Please retry.");
        setDraft(question);
        return;
      }
      const visible = accumulated
        .replace(/\n*<!--OUTSEE_META:[\s\S]*?-->/g, "")
        .replace(/\n*<!--OUTSEE_ERROR:[\s\S]*?-->/g, "")
        .trim();
      if (!visible) {
        setChatError("AI Companion returned an empty response. Please retry.");
        setDraft(question);
        return;
      }
      pendingScrollRef.current = "smooth";
    } catch (err) {
      setChatError(
        err instanceof Error && err.name === "TimeoutError"
          ? "AI Companion timed out. Please retry."
          : "Could not reach AI Companion.",
      );
      setDraft(question);
    } finally {
      setAskingAi(false);
    }
  };

  const handleReaction = async (messageId: string, emoji: string) => {
    // Capture snapshot for safe rollback if server mutation fails
    const prevSnapshot = messages.find((m) => m.id === messageId)?.reactions ?? [];
    const applyToggle = (list: ChatMessageView["reactions"], forceAdding?: boolean) => {
      const next = [...list];
      const idx = next.findIndex((r) => r.emoji === emoji);
      const adding =
        forceAdding !== undefined ? forceAdding : !(idx >= 0 && next[idx]!.reactedByMe);
      if (adding) {
        if (idx >= 0) {
          next[idx] = { ...next[idx]!, count: next[idx]!.count + 1, reactedByMe: true };
        } else {
          next.push({ emoji, count: 1, reactedByMe: true });
        }
      } else if (idx >= 0) {
        const updatedCount = next[idx]!.count - 1;
        if (updatedCount <= 0) next.splice(idx, 1);
        else next[idx] = { ...next[idx]!, count: updatedCount, reactedByMe: false };
      }
      return next;
    };

    // Immediate optimistic update
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, reactions: applyToggle(m.reactions) } : m)),
    );

    const res = await toggleReactionAction({
      messageId,
      conversationId: initial.conversationId,
      emoji,
    });
    if (!res.ok) {
      // Roll back optimistic state on failure
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, reactions: prevSnapshot } : m)),
      );
      setChatError(res.error);
      toast.error(res.error);
      return;
    }
    // Reconcile with authoritative server response
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, reactions: applyToggle(prevSnapshot, res.data.added) } : m,
      ),
    );
  };

  const handleDelete = async (messageId: string) => {
    if (deletingIds.has(messageId)) return;
    const target = messages.find((m) => m.id === messageId);
    const isVoice = Boolean(
      target && (target.kind === "voice" || target.attachments.some((a) => a.kind === "audio")),
    );

    setDeletingIds((prev) => {
      const next = new Set(prev);
      next.add(messageId);
      return next;
    });
    setChatError(null);

    try {
      const res = await deleteMessageAction(messageId, initial.conversationId);
      if (!res.ok) {
        setChatError(res.error);
        toast.error(res.error);
        return;
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, body: null, attachments: [], deletedAt: new Date().toISOString() }
            : m,
        ),
      );
      toast.success(isVoice ? "Voice message deleted." : "Message deleted.");
    } catch {
      const fallback = "Could not delete message. Please try again.";
      setChatError(fallback);
      toast.error(fallback);
    } finally {
      setDeletingIds((prev) => {
        const next = new Set(prev);
        next.delete(messageId);
        return next;
      });
    }
  };

  // Ref-backed handlers + memoized message stream keep typing/composer state changes
  // from re-rendering unchanged message bubbles, AudioPlayers, or suggestion regexes.
  const handlersRef = React.useRef({
    handleRetry,
    handleCancelFailedMessage,
    handleReaction,
    handleDelete,
  });
  React.useEffect(() => {
    handlersRef.current = {
      handleRetry,
      handleCancelFailedMessage,
      handleReaction,
      handleDelete,
    };
  });

  const renderedMessages = React.useMemo(
    () =>
      messages.map((msg) => {
        const isMine = msg.senderId === currentUserId;
        const suggestion = outingId && !msg.deletedAt ? suggestActionFromMessage(msg.body) : null;

        return (
          <div
            key={msg.id}
            className={`group flex gap-2.5 ${isMine ? "flex-row-reverse" : "flex-row"}`}
          >
            {!isMine ? <Avatar src={msg.senderAvatarUrl} name={msg.senderName} size="sm" /> : null}
            <div
              className={`max-w-[82%] space-y-1 sm:max-w-[70%] ${isMine ? "items-end flex flex-col" : ""}`}
            >
              <div className="flex items-center gap-2 text-[11px] text-ink-muted">
                {msg.isAi ? (
                  <Badge variant="accent" className="text-[10px]">
                    AI Companion
                  </Badge>
                ) : !isMine ? (
                  <span className="font-medium text-ink">{msg.senderName}</span>
                ) : null}
                <time>{formatRelativeTime(msg.createdAt)}</time>
                {msg.editedAt && !msg.deletedAt ? <span>(edited)</span> : null}
              </div>

              <div
                className={`rounded-2xl px-3.5 py-2 text-sm ${
                  isMine
                    ? "bg-accent text-accent-ink"
                    : "border border-border bg-surface-muted text-ink"
                }`}
              >
                {msg.replyPreview ? (
                  <div className="mb-1.5 rounded border-l-2 border-current/40 pl-2 text-xs opacity-80">
                    <span className="font-semibold">{msg.replyPreview.senderName}: </span>
                    {msg.replyPreview.body}
                  </div>
                ) : null}

                {msg.deletedAt ? (
                  <span className="italic opacity-70">Message deleted</span>
                ) : (
                  <>
                    {msg.body ? (
                      <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                    ) : null}
                    {msg.attachments.map((att) => (
                      <div key={att.id} className="mt-2">
                        {att.kind === "image" && att.signedUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={att.signedUrl}
                            alt={att.fileName}
                            loading="lazy"
                            decoding="async"
                            className="min-h-[120px] max-h-60 w-auto max-w-full rounded-lg bg-surface-muted object-cover"
                          />
                        ) : att.kind === "audio" && att.expired ? (
                          <div className="rounded-lg border border-border bg-surface-muted/60 px-3 py-2 text-xs italic text-ink-muted">
                            Voice message expired (48h retention).
                          </div>
                        ) : att.kind === "audio" && att.signedUrl ? (
                          <AudioPlayer
                            src={att.signedUrl}
                            durationHint={att.durationSeconds}
                            expiresAt={att.expiresAt}
                          />
                        ) : att.kind === "video" && att.signedUrl ? (
                          <video
                            src={att.signedUrl}
                            controls
                            preload="metadata"
                            className="max-h-60 rounded-lg"
                          />
                        ) : att.signedUrl ? (
                          <a
                            href={att.signedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs underline"
                          >
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            {att.fileName}
                          </a>
                        ) : null}
                      </div>
                    ))}
                  </>
                )}
              </div>

              {/* Delivery status / retry / cancel */}
              {msg.deliveryStatus === "sending" ? (
                <span className="inline-flex items-center gap-1 text-[10px] text-ink-muted">
                  <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                  Sending…
                </span>
              ) : null}
              {msg.deliveryStatus === "uploading" ? (
                <span className="inline-flex items-center gap-1 text-[10px] text-ink-muted">
                  <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                  Uploading…
                </span>
              ) : null}
              {msg.deliveryStatus === "sent" && isMine ? (
                <span className="text-[10px] text-ink-subtle">Sent</span>
              ) : null}
              {msg.deliveryStatus === "failed" ? (
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => void handlersRef.current.handleRetry(msg)}
                    className="inline-flex items-center gap-1 text-destructive hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" /> Failed — Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => handlersRef.current.handleCancelFailedMessage(msg)}
                    className="text-ink-muted hover:text-ink hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              ) : null}

              {/* Existing reactions */}
              {msg.reactions.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {msg.reactions.map((r) => (
                    <button
                      key={r.emoji}
                      type="button"
                      onClick={() => handlersRef.current.handleReaction(msg.id, r.emoji)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${
                        r.reactedByMe
                          ? "border-accent bg-accent-soft text-accent"
                          : "border-border bg-surface text-ink-muted"
                      }`}
                    >
                      <span>{r.emoji}</span>
                      <span>{r.count}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              {/* Linked actions badge */}
              {msg.actionLinks.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {msg.actionLinks.map((l) => (
                    <Badge key={l.actionType} variant="accent" className="text-[10px]">
                      Converted · {l.actionType.replace("_", " ")}
                    </Badge>
                  ))}
                </div>
              ) : null}

              {/* Compact hover/tap actions */}
              {!msg.deletedAt &&
              msg.deliveryStatus !== "sending" &&
              msg.deliveryStatus !== "uploading" &&
              msg.deliveryStatus !== "failed" ? (
                <div className="flex flex-wrap items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
                  {ALLOWED_REACTION_EMOJIS.slice(0, 3).map((em) => (
                    <button
                      key={em}
                      type="button"
                      aria-label={`React ${em}`}
                      onClick={() => handlersRef.current.handleReaction(msg.id, em)}
                      className="rounded px-1 text-xs hover:bg-surface-muted"
                    >
                      {em}
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-label="Reply"
                    onClick={() => setReplyTo(msg)}
                    className="rounded p-1 text-ink-muted hover:bg-surface-muted hover:text-ink"
                  >
                    <Reply className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  {outingId && msg.body ? (
                    <button
                      type="button"
                      aria-label="Convert message to action"
                      onClick={() => setConvertTarget(msg)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-accent hover:bg-accent-soft"
                    >
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      {suggestion ? suggestion.label : "Action"}
                    </button>
                  ) : null}
                  {isMine && msg.body ? (
                    <button
                      type="button"
                      aria-label="Edit message"
                      onClick={() => {
                        setEditingMsg(msg);
                        setDraft(msg.body ?? "");
                      }}
                      className="rounded p-1 text-ink-muted hover:bg-surface-muted hover:text-ink"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                  {isMine ? (
                    msg.kind === "voice" || msg.attachments.some((a) => a.kind === "audio") ? (
                      <HoldToDeleteButton
                        deleting={deletingIds.has(msg.id)}
                        onConfirmDelete={() => handlersRef.current.handleDelete(msg.id)}
                      />
                    ) : (
                      <button
                        type="button"
                        aria-label="Delete message"
                        disabled={deletingIds.has(msg.id)}
                        onClick={() => void handlersRef.current.handleDelete(msg.id)}
                        className="rounded p-1 text-ink-muted hover:bg-surface-muted hover:text-destructive disabled:opacity-50"
                      >
                        {deletingIds.has(msg.id) ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    )
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        );
      }),
    [messages, currentUserId, outingId, deletingIds],
  );

  return (
    <div className="flex h-[calc(100dvh-13rem)] min-h-[360px] max-h-[680px] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-card md:h-[min(72dvh,660px)]">
      {/* Header status bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-ink">{initial.title}</h2>
          <p className="text-[11px] text-ink-muted">
            {onlineCount} online
            {typingUsers.length > 0 ? ` · ${typingUsers.join(", ")} typing…` : ""}
          </p>
        </div>
        {!connected ? (
          <Badge variant="warm">
            <WifiOff className="h-3 w-3" aria-hidden="true" />
            Reconnecting…
          </Badge>
        ) : null}
      </div>

      {/* Message stream */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const nearBottom = isNearBottom(el);
          isNearBottomRef.current = nearBottom;
          setShowJumpLatest(!nearBottom);
          if (nearBottom) {
            setUnreadWhileScrolledUp(0);
          }
        }}
        className="relative flex-1 space-y-3 overflow-y-auto overscroll-y-contain touch-pan-y px-3 py-4 sm:px-4"
      >
        {hasMore ? (
          <div className="flex justify-center">
            <Button size="sm" variant="outline" disabled={loadingOlder} onClick={handleLoadOlder}>
              {loadingOlder ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Load earlier messages
            </Button>
          </div>
        ) : null}

        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-sm text-ink-muted">
            No messages yet. Say hi or share a plan!
          </div>
        ) : (
          renderedMessages
        )}
        <div ref={bottomSentinelRef} aria-hidden="true" className="h-px w-full shrink-0" />
      </div>

      {showJumpLatest || unreadWhileScrolledUp > 0 ? (
        <div className="flex shrink-0 justify-center border-t border-border/60 bg-surface-muted/40 py-1.5">
          <Button
            size="sm"
            variant={unreadWhileScrolledUp > 0 ? "primary" : "ghost"}
            className="h-7 rounded-full text-xs"
            onClick={() => scrollToBottomNow(true)}
          >
            <ArrowDown className="h-3 w-3" aria-hidden="true" />
            {unreadWhileScrolledUp > 0
              ? `New messages (${unreadWhileScrolledUp})`
              : "Jump to latest"}
          </Button>
        </div>
      ) : null}

      {askingAi ? (
        <div
          role="status"
          className="flex shrink-0 items-center gap-2 border-t border-border/60 bg-accent-soft/40 px-3 py-1.5 text-xs text-accent"
        >
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          <span>AI Companion is thinking… (messaging stays available)</span>
        </div>
      ) : null}

      {/* Error banner */}
      {chatError ? (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 bg-destructive-soft px-3 py-1.5 text-xs text-destructive"
        >
          <span>{chatError}</span>
          <button type="button" onClick={() => setChatError(null)} aria-label="Dismiss error">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* Voice recorder bar (lazy loaded) */}
      {showVoice ? (
        <div className="shrink-0 border-t border-border p-2">
          <VoiceRecorder
            onSend={(file, duration) => handleUploadFile(file, { isVoice: true, duration })}
            onCancel={() => setShowVoice(false)}
          />
        </div>
      ) : null}

      {/* Emoji picker popover (lazy loaded) */}
      {showEmojiPicker ? (
        <div className="shrink-0 border-t border-border bg-surface-muted/30 p-2">
          <LazyEmojiPicker onSelect={handleInsertEmoji} onClose={() => setShowEmojiPicker(false)} />
        </div>
      ) : null}

      {/* Reply / edit context strip */}
      {replyTo || editingMsg ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-surface-muted/50 px-3 py-1.5 text-xs">
          <span className="truncate text-ink-muted">
            {editingMsg ? "Editing message" : `Replying to ${replyTo?.senderName}`}
          </span>
          <button
            type="button"
            onClick={() => {
              setReplyTo(null);
              setEditingMsg(null);
              setDraft("");
            }}
            aria-label="Cancel"
          >
            <X className="h-3.5 w-3.5 text-ink-muted" />
          </button>
        </div>
      ) : null}

      {/* Composer */}
      <form
        onSubmit={handleSendText}
        className="flex shrink-0 items-center gap-1.5 border-t border-border bg-surface p-2.5"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/mp4,video/webm,audio/*,application/pdf,text/plain,text/csv"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleUploadFile(f);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-9 w-9 shrink-0"
          aria-label="Attach media or file"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Paperclip className="h-4 w-4" />
          )}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-9 w-9 shrink-0"
          aria-label="Insert emoji"
          aria-expanded={showEmojiPicker}
          onClick={() => {
            setShowVoice(false);
            setShowEmojiPicker((v) => !v);
          }}
        >
          <Smile className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-9 w-9 shrink-0"
          aria-label="Record voice message"
          aria-expanded={showVoice}
          onClick={() => {
            setShowEmojiPicker(false);
            setShowVoice((v) => !v);
          }}
        >
          <Mic className="h-4 w-4" />
        </Button>
        <Input
          ref={composerInputRef}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            emitTyping();
          }}
          placeholder={editingMsg ? "Update your message…" : "Message the group…"}
          className="flex-1"
          maxLength={4000}
        />
        {aiEnabledInChat ? (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-9 w-9 shrink-0 text-accent"
            aria-label="Ask AI Companion"
            title="Ask AI Companion (uses your saved provider key)"
            disabled={askingAi}
            onClick={() => void handleAskAi()}
          >
            {askingAi ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
          </Button>
        ) : null}
        <Button
          type="submit"
          size="icon"
          className="h-9 w-9 shrink-0"
          aria-label="Send message"
          disabled={!draft.trim()}
        >
          <Send className="h-4 w-4" />
        </Button>
      </form>

      {convertTarget && outingId ? (
        <ActionConvertDialog
          open={Boolean(convertTarget)}
          onOpenChange={(open) => {
            if (!open) setConvertTarget(null);
          }}
          messageId={convertTarget.id}
          messageBody={convertTarget.body ?? ""}
          conversationId={initial.conversationId}
          outingId={outingId}
          members={members}
          currentUserId={currentUserId}
        />
      ) : null}
    </div>
  );
}
