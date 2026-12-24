import { isSupabaseConfigured } from "@/lib/env";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import type { GroupRole, InvitationStatus, NotificationType } from "@/types/database";

export interface NotificationInviteActionInfo {
  invitationId: string;
  groupId: string;
  groupName: string;
  inviterName: string;
  inviterAvatarUrl: string | null;
  role: GroupRole;
  status: InvitationStatus;
  expiresAt: string;
}

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  href: string | null;
  isRead: boolean;
  createdAt: string;
  entityId: string | null;
  invite?: NotificationInviteActionInfo | null;
}

export interface NotificationPreferencesView {
  messagesEnabled: boolean;
  repliesMentionsEnabled: boolean;
  invitesEnabled: boolean;
  outingUpdatesEnabled: boolean;
  tasksEnabled: boolean;
  expensesEnabled: boolean;
  pushEnabled: boolean;
}

const DEFAULT_PREFS: NotificationPreferencesView = {
  messagesEnabled: true,
  repliesMentionsEnabled: true,
  invitesEnabled: true,
  outingUpdatesEnabled: true,
  tasksEnabled: true,
  expensesEnabled: true,
  pushEnabled: false,
};

export async function getMyNotifications(limit = 40): Promise<{
  items: NotificationItem[];
  unreadCount: number;
  preferences: NotificationPreferencesView;
  hasPushSubscription: boolean;
}> {
  if (!isSupabaseConfigured()) {
    return {
      items: [],
      unreadCount: 0,
      preferences: DEFAULT_PREFS,
      hasPushSubscription: false,
    };
  }
  const user = await getCurrentUser();
  if (!user) {
    return {
      items: [],
      unreadCount: 0,
      preferences: DEFAULT_PREFS,
      hasPushSubscription: false,
    };
  }

  const supabase = await createClient();
  const [listRes, unreadRes, prefsRes, subRes] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, type, title, body, href, entity_id, is_read, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(limit),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("is_read", false),
    supabase
      .from("notification_preferences")
      .select(
        "messages_enabled, replies_mentions_enabled, invites_enabled, outing_updates_enabled, tasks_enabled, expenses_enabled, push_enabled",
      )
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("push_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id),
  ]);

  const rawItems = listRes.data ?? [];
  const inviteEntityIds = rawItems
    .filter((n) => n.type === "group_invite" && n.entity_id)
    .map((n) => n.entity_id!)
    .slice(0, 20);

  // Batch-load invitation state so recipients can Accept / Decline directly from Alerts
  const inviteMap = new Map<string, NotificationInviteActionInfo>();
  if (inviteEntityIds.length > 0) {
    const { data: invites } = await supabase
      .from("group_invitations")
      .select(
        "id, group_id, role, status, expires_at, groups(name), inviter:profiles!group_invitations_invited_by_fkey(display_name, avatar_url)",
      )
      .in("id", inviteEntityIds)
      .eq("invited_user_id", user.id);

    for (const inv of invites ?? []) {
      const grp = inv.groups as unknown as { name: string } | null;
      const inviter = inv.inviter as unknown as {
        display_name: string;
        avatar_url: string | null;
      } | null;
      inviteMap.set(inv.id, {
        invitationId: inv.id,
        groupId: inv.group_id,
        groupName: grp?.name ?? "Group",
        inviterName: inviter?.display_name ?? "A group admin",
        inviterAvatarUrl: inviter?.avatar_url ?? null,
        role: inv.role,
        status: inv.status,
        expiresAt: inv.expires_at,
      });
    }
  }

  const prefs = prefsRes.data;
  return {
    items: rawItems.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      href: n.href,
      isRead: n.is_read,
      createdAt: n.created_at,
      entityId: n.entity_id,
      invite:
        n.type === "group_invite" && n.entity_id ? (inviteMap.get(n.entity_id) ?? null) : null,
    })),
    unreadCount: unreadRes.count ?? 0,
    preferences: prefs
      ? {
          messagesEnabled: prefs.messages_enabled,
          repliesMentionsEnabled: prefs.replies_mentions_enabled,
          invitesEnabled: prefs.invites_enabled,
          outingUpdatesEnabled: prefs.outing_updates_enabled,
          tasksEnabled: prefs.tasks_enabled,
          expensesEnabled: prefs.expenses_enabled,
          pushEnabled: prefs.push_enabled,
        }
      : DEFAULT_PREFS,
    hasPushSubscription: (subRes.count ?? 0) > 0,
  };
}
