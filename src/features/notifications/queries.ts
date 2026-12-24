import { isSupabaseConfigured } from "@/lib/env";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import type { NotificationType } from "@/types/database";

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  href: string | null;
  isRead: boolean;
  createdAt: string;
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
      .select("id, type, title, body, href, is_read, created_at")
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

  const prefs = prefsRes.data;
  return {
    items: (listRes.data ?? []).map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      href: n.href,
      isRead: n.is_read,
      createdAt: n.created_at,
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
