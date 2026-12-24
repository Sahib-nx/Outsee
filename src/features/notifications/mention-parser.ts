import type { NotificationType } from "@/types/database";

export interface MemberForNotification {
  userId: string;
  displayName: string;
  muted: boolean;
  messagesEnabled: boolean;
  repliesMentionsEnabled: boolean;
}

export interface PlannedNotification {
  userId: string;
  type: NotificationType;
  dedupeKey: string;
}

/**
 * Pure mention extractor matching "@display name" or "@firstword" against group members.
 */
export function extractMentionedUserIds(
  body: string | null | undefined,
  members: { userId: string; displayName: string }[],
  senderId: string,
): Set<string> {
  const matched = new Set<string>();
  if (!body || !body.includes("@")) return matched;
  const lower = body.toLowerCase();

  for (const m of members) {
    if (m.userId === senderId) continue;
    const full = m.displayName.trim().toLowerCase();
    const first = full.split(/\s+/)[0] ?? "";
    if (full && lower.includes(`@${full}`)) {
      matched.add(m.userId);
    } else if (first.length >= 2 && new RegExp(`@${escapeRegex(first)}\\b`, "i").test(lower)) {
      matched.add(m.userId);
    }
  }
  return matched;
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Pure recipient planner for chat messages:
 * - Never notifies sender.
 * - Skips muted conversation members.
 * - Prioritizes 'reply' > 'mention' > 'message' (no duplicate alerts for the same user/message).
 * - Respects per-user preference flags.
 */
export function planMessageNotifications(params: {
  messageId: string;
  senderId: string;
  replyToSenderId: string | null;
  mentionedUserIds: Set<string>;
  members: MemberForNotification[];
}): PlannedNotification[] {
  const planned: PlannedNotification[] = [];

  for (const m of params.members) {
    if (m.userId === params.senderId) continue;
    if (m.muted) continue;

    if (params.replyToSenderId && m.userId === params.replyToSenderId) {
      if (m.repliesMentionsEnabled) {
        planned.push({
          userId: m.userId,
          type: "reply",
          dedupeKey: `msg:${params.messageId}:reply:${m.userId}`,
        });
      }
      continue;
    }

    if (params.mentionedUserIds.has(m.userId)) {
      if (m.repliesMentionsEnabled) {
        planned.push({
          userId: m.userId,
          type: "mention",
          dedupeKey: `msg:${params.messageId}:mention:${m.userId}`,
        });
      }
      continue;
    }

    if (m.messagesEnabled) {
      planned.push({
        userId: m.userId,
        type: "message",
        dedupeKey: `msg:${params.messageId}:message:${m.userId}`,
      });
    }
  }

  return planned;
}
