import { NotificationsPanel } from "@/features/notifications/components/notifications-panel";
import { getMyNotifications } from "@/features/notifications/queries";
import { isWebPushConfigured } from "@/features/notifications/web-push";

export const metadata = {
  title: "Notifications",
};

export default async function NotificationsPage() {
  const data = await getMyNotifications(40);
  const pushConfigured = isWebPushConfigured();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Notifications</h1>
        <p className="text-sm text-ink-muted">
          Messages, replies, invitations, preparation updates, and device preferences.
        </p>
      </header>

      <NotificationsPanel
        items={data.items}
        unreadCount={data.unreadCount}
        preferences={data.preferences}
        hasPushSubscription={data.hasPushSubscription}
        pushConfigured={pushConfigured}
        vapidPublicKey={pushConfigured ? process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY : undefined}
      />
    </div>
  );
}
