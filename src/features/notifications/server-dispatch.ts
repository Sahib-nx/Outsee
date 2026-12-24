import {
  extractMentionedUserIds,
  planMessageNotifications,
} from "@/features/notifications/mention-parser";
import { sendWebPushToUsers } from "@/features/notifications/web-push";
import { sendGroupInvitationEmail } from "@/lib/email";
import { getAppUrl } from "@/lib/env";
import { getServerAdminClient } from "@/lib/supabase/admin";

/**
 * Create deduplicated in-app notifications (and optional privacy-preserving Web Push)
 * for a newly sent chat message, reply, or mention.
 * Safe to invoke inside Next.js after() so message sending returns immediately.
 */
export async function dispatchMessageNotifications(params: {
  conversationId: string;
  messageId: string;
  senderId: string;
  body: string | null;
  kind: "text" | "voice" | "media";
  replyToId: string | null;
}): Promise<{ created: number }> {
  const admin = getServerAdminClient();
  if (!admin) return { created: 0 };

  const { data: conv } = await admin
    .from("conversations")
    .select("id, scope, group_id, outing_id, title")
    .eq("id", params.conversationId)
    .maybeSingle();
  if (!conv) return { created: 0 };

  const [membersRes, convMembersRes, senderRes, replyMsgRes] = await Promise.all([
    admin
      .from("group_members")
      .select("user_id, profiles(display_name)")
      .eq("group_id", conv.group_id),
    admin.from("conversation_members").select("user_id, muted").eq("conversation_id", conv.id),
    admin.from("profiles").select("display_name").eq("id", params.senderId).maybeSingle(),
    params.replyToId
      ? admin.from("messages").select("sender_id").eq("id", params.replyToId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const rawMembers = membersRes.data ?? [];
  const memberIds = rawMembers.map((m) => m.user_id).filter((id) => id !== params.senderId);
  if (memberIds.length === 0) return { created: 0 };

  const { data: prefsRows } = await admin
    .from("notification_preferences")
    .select("user_id, messages_enabled, replies_mentions_enabled")
    .in("user_id", memberIds);

  const mutedSet = new Set(
    (convMembersRes.data ?? []).filter((cm) => cm.muted).map((cm) => cm.user_id),
  );
  const prefsMap = new Map((prefsRows ?? []).map((p) => [p.user_id, p]));

  const membersWithNames = rawMembers.map((m) => ({
    userId: m.user_id,
    displayName:
      (m.profiles as unknown as { display_name: string } | null)?.display_name ?? "Member",
  }));

  const mentionedUserIds = extractMentionedUserIds(params.body, membersWithNames, params.senderId);

  const planned = planMessageNotifications({
    messageId: params.messageId,
    senderId: params.senderId,
    replyToSenderId: replyMsgRes.data?.sender_id ?? null,
    mentionedUserIds,
    members: membersWithNames.map((m) => {
      const pref = prefsMap.get(m.userId);
      return {
        userId: m.userId,
        displayName: m.displayName,
        muted: mutedSet.has(m.userId),
        messagesEnabled: pref ? pref.messages_enabled : true,
        repliesMentionsEnabled: pref ? pref.replies_mentions_enabled : true,
      };
    }),
  });

  if (planned.length === 0) return { created: 0 };

  const senderName = senderRes.data?.display_name ?? "Someone";
  const href =
    conv.scope === "outing" && conv.outing_id
      ? `/outings/${conv.outing_id}?tab=chat`
      : `/groups/${conv.group_id}/chat`;

  const previewText =
    params.kind === "voice"
      ? "Sent a voice message"
      : params.kind === "media"
        ? "Shared an attachment"
        : "Open chat to view message";

  const rows = planned.map((p) => ({
    user_id: p.userId,
    type: p.type,
    title:
      p.type === "reply"
        ? `${senderName} replied in ${conv.title}`
        : p.type === "mention"
          ? `${senderName} mentioned you in ${conv.title}`
          : `New message in ${conv.title}`,
    body: previewText,
    href,
    actor_id: params.senderId,
    entity_id: params.messageId,
    dedupe_key: p.dedupeKey,
  }));

  const { error } = await admin
    .from("notifications")
    .upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true });

  if (error) return { created: 0 };

  // Privacy-preserving Web Push delivery (does not leak raw message body)
  await sendWebPushToUsers(
    planned.map((p) => p.userId),
    {
      title: `Outsee · ${conv.title}`,
      body:
        params.kind === "voice"
          ? `${senderName} sent a voice message.`
          : `${senderName} sent a new message.`,
      href,
    },
  );

  return { created: rows.length };
}

async function findAuthUserIdByEmail(
  admin: NonNullable<ReturnType<typeof getServerAdminClient>>,
  normalizedEmail: string,
): Promise<string | null> {
  const perPage = 200;
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error || !data?.users || data.users.length === 0) break;
    const match = data.users.find((u) => u.email?.toLowerCase() === normalizedEmail);
    if (match) return match.id;
    if (data.users.length < perPage) break;
  }
  return null;
}

/**
 * Notify a registered user when they receive a new group invitation (in-app + optional Web Push).
 * When the email does not belong to an existing Outsee account, dispatches a real invitation email
 * via the configured server-side email provider (Resend) without leaking account existence to callers.
 */
export async function dispatchGroupInviteNotification(params: {
  groupId: string;
  invitedEmail: string;
  inviterId: string;
  note?: string | null;
}): Promise<{
  created: number;
  channel: "in_app" | "email" | "email_not_configured" | "skipped";
  emailSent: boolean;
  emailError?: string;
}> {
  const admin = getServerAdminClient();
  if (!admin) return { created: 0, channel: "skipped", emailSent: false };

  const normalizedEmail = params.invitedEmail.trim().toLowerCase();
  const [{ data: group }, { data: inviter }, targetUserId] = await Promise.all([
    admin.from("groups").select("name").eq("id", params.groupId).maybeSingle(),
    admin.from("profiles").select("display_name").eq("id", params.inviterId).maybeSingle(),
    findAuthUserIdByEmail(admin, normalizedEmail),
  ]);

  if (!group) return { created: 0, channel: "skipped", emailSent: false };
  const inviterName = inviter?.display_name ?? "A group admin";

  // Non-member path: send a real invitation email via configured server-side provider (Resend).
  if (!targetUserId) {
    const inviteUrl = `${getAppUrl()}/auth/sign-up?next=${encodeURIComponent("/groups")}`;
    const emailRes = await sendGroupInvitationEmail({
      to: normalizedEmail,
      groupName: group.name,
      inviterName,
      inviteUrl,
      note: params.note,
    });
    if (emailRes.ok) {
      return { created: 0, channel: "email", emailSent: true };
    }
    return {
      created: 0,
      channel: emailRes.reason === "not_configured" ? "email_not_configured" : "skipped",
      emailSent: false,
      emailError: emailRes.error,
    };
  }

  if (targetUserId === params.inviterId) {
    return { created: 0, channel: "skipped", emailSent: false };
  }

  const { data: invitation } = await admin
    .from("group_invitations")
    .select("id")
    .eq("group_id", params.groupId)
    .eq("invited_user_id", targetUserId)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!invitation) return { created: 0, channel: "skipped", emailSent: false };

  const { data: pref } = await admin
    .from("notification_preferences")
    .select("invites_enabled")
    .eq("user_id", targetUserId)
    .maybeSingle();

  if (pref && !pref.invites_enabled) {
    return { created: 0, channel: "skipped", emailSent: false };
  }

  const dedupeKey = `invite:${invitation.id}:${targetUserId}`;

  const { error } = await admin.from("notifications").upsert(
    {
      user_id: targetUserId,
      type: "group_invite",
      title: `${inviterName} invited you to join ${group.name}`,
      body: params.note?.trim() || "Accept or decline right here in Alerts.",
      href: "/notifications",
      actor_id: params.inviterId,
      entity_id: invitation.id,
      dedupe_key: dedupeKey,
    },
    { onConflict: "dedupe_key", ignoreDuplicates: true },
  );

  if (error) return { created: 0, channel: "skipped", emailSent: false };

  // Privacy-preserving Web Push runs independently (failure never affects in-app invitation)
  await sendWebPushToUsers([targetUserId], {
    title: "Outsee · Group invitation",
    body: `${inviterName} invited you to join ${group.name}.`,
    href: "/notifications",
  }).catch(() => undefined);

  return { created: 1, channel: "in_app", emailSent: false };
}
