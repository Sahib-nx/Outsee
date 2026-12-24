import * as webpush from "web-push";
import { getServerAdminClient } from "@/lib/supabase/admin";

export interface PushPayload {
  title: string;
  body: string;
  href: string;
}

let vapidInitialized = false;

export function isWebPushConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim(),
  );
}

function ensureVapidConfigured(): boolean {
  if (!isWebPushConfigured()) return false;
  if (!vapidInitialized) {
    const subject = process.env.VAPID_SUBJECT?.trim() || "mailto:support@outsee.app";
    webpush.setVapidDetails(
      subject,
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!.trim(),
      process.env.VAPID_PRIVATE_KEY!.trim(),
    );
    vapidInitialized = true;
  }
  return true;
}

/**
 * Send privacy-preserving Web Push notifications to opted-in users.
 * Automatically deletes expired/invalid subscriptions (HTTP 404 / 410).
 * Never logs secrets or endpoints and never throws into caller flows.
 */
export async function sendWebPushToUsers(
  userIds: string[],
  payload: PushPayload,
): Promise<{ sent: number; removed: number; skipped: boolean }> {
  if (userIds.length === 0 || !ensureVapidConfigured()) {
    return { sent: 0, removed: 0, skipped: true };
  }

  const admin = getServerAdminClient();
  if (!admin) {
    return { sent: 0, removed: 0, skipped: true };
  }

  const uniqueIds = Array.from(new Set(userIds));
  const [prefsRes, subsRes] = await Promise.all([
    admin.from("notification_preferences").select("user_id, push_enabled").in("user_id", uniqueIds),
    admin
      .from("push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth")
      .in("user_id", uniqueIds),
  ]);

  const pushEnabledSet = new Set(
    (prefsRes.data ?? []).filter((p) => p.push_enabled).map((p) => p.user_id),
  );
  const activeSubs = (subsRes.data ?? []).filter((s) => pushEnabledSet.has(s.user_id));

  if (activeSubs.length === 0) {
    return { sent: 0, removed: 0, skipped: false };
  }

  const body = JSON.stringify({
    title: payload.title.slice(0, 80),
    body: payload.body.slice(0, 140),
    href: payload.href.startsWith("/") ? payload.href : "/notifications",
  });

  let sent = 0;
  const expiredIds: string[] = [];

  await Promise.allSettled(
    activeSubs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          body,
          { TTL: 3600, timeout: 5000 },
        );
        sent += 1;
      } catch (err) {
        const statusCode =
          typeof err === "object" && err !== null && "statusCode" in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.push(sub.id);
        }
      }
    }),
  );

  if (expiredIds.length > 0) {
    await admin.from("push_subscriptions").delete().in("id", expiredIds);
  }

  return { sent, removed: expiredIds.length, skipped: false };
}
