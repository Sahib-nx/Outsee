"use server";

import { revalidatePath } from "next/cache";
import {
  notificationPreferencesSchema,
  pushSubscriptionSchema,
} from "@/features/notifications/schemas";
import { toSafeErrorMessage } from "@/lib/errors";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { ActionResult } from "@/types/result";

export async function markNotificationReadAction(id: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(id)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id);

  if (error)
    return { ok: false, error: toSafeErrorMessage(error, "Could not update notification.") };
  revalidatePath("/notifications");
  return { ok: true, data: undefined };
}

export async function markAllNotificationsReadAction(): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("is_read", false);

  if (error) return { ok: false, error: toSafeErrorMessage(error, "Could not mark all read.") };
  revalidatePath("/notifications");
  return { ok: true, data: undefined };
}

export async function updateNotificationPreferencesAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = notificationPreferencesSchema.safeParse({
    messagesEnabled: formData.get("messagesEnabled") === "on",
    repliesMentionsEnabled: formData.get("repliesMentionsEnabled") === "on",
    invitesEnabled: formData.get("invitesEnabled") === "on",
    outingUpdatesEnabled: formData.get("outingUpdatesEnabled") === "on",
    tasksEnabled: formData.get("tasksEnabled") === "on",
    expensesEnabled: formData.get("expensesEnabled") === "on",
    pushEnabled: formData.get("pushEnabled") === "on",
  });
  if (!parsed.success) return { ok: false, error: "Invalid preferences." };

  const supabase = await createClient();
  const { error } = await supabase.from("notification_preferences").upsert(
    {
      user_id: user.id,
      messages_enabled: parsed.data.messagesEnabled,
      replies_mentions_enabled: parsed.data.repliesMentionsEnabled,
      invites_enabled: parsed.data.invitesEnabled,
      outing_updates_enabled: parsed.data.outingUpdatesEnabled,
      tasks_enabled: parsed.data.tasksEnabled,
      expenses_enabled: parsed.data.expensesEnabled,
      push_enabled: parsed.data.pushEnabled,
    },
    { onConflict: "user_id" },
  );

  if (error) return { ok: false, error: toSafeErrorMessage(error, "Could not save preferences.") };
  revalidatePath("/notifications");
  return { ok: true, data: undefined, message: "Notification preferences saved." };
}

export async function savePushSubscriptionAction(input: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
}): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = pushSubscriptionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid push subscription." };

  const supabase = await createClient();
  const { error } = await supabase.from("push_subscriptions").upsert(
    {
      user_id: user.id,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      user_agent: input.userAgent?.slice(0, 300) ?? null,
    },
    { onConflict: "endpoint" },
  );

  if (error)
    return { ok: false, error: toSafeErrorMessage(error, "Could not save push subscription.") };
  revalidatePath("/notifications");
  return { ok: true, data: undefined, message: "Push notifications enabled on this device." };
}

export async function removePushSubscriptionAction(endpoint: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const supabase = await createClient();
  await supabase
    .from("push_subscriptions")
    .delete()
    .eq("user_id", user.id)
    .eq("endpoint", endpoint);
  revalidatePath("/notifications");
  return { ok: true, data: undefined };
}
