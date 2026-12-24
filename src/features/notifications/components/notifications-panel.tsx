"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, BellOff, Check, CheckCheck, Loader2, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { respondToInvitationAction } from "@/features/groups/actions";
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
  savePushSubscriptionAction,
  updateNotificationPreferencesAction,
} from "@/features/notifications/actions";
import type {
  NotificationItem,
  NotificationPreferencesView,
} from "@/features/notifications/queries";
import { formatRelativeTime } from "@/lib/utils";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

export function NotificationsPanel({
  items,
  unreadCount,
  preferences,
  hasPushSubscription,
  pushConfigured,
  vapidPublicKey,
}: {
  items: NotificationItem[];
  unreadCount: number;
  preferences: NotificationPreferencesView;
  hasPushSubscription: boolean;
  pushConfigured: boolean;
  vapidPublicKey?: string;
}) {
  const router = useRouter();
  const [prefState, prefAction, isSavingPrefs] = React.useActionState(
    updateNotificationPreferencesAction,
    null,
  );
  const [busy, setBusy] = React.useState(false);
  const [busyItemId, setBusyItemId] = React.useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = React.useState<Record<string, "accept" | "decline">>({});
  const [resolvedInvites, setResolvedInvites] = React.useState<Record<string, string>>({});
  const [enablingPush, setEnablingPush] = React.useState(false);
  const [pushMessage, setPushMessage] = React.useState<string | null>(null);
  const [renderNow] = React.useState(() => Date.now());

  const handleRespondInvite = async (invitationId: string, groupName: string, accept: boolean) => {
    if (inviteBusy[invitationId]) return;
    setInviteBusy((prev) => ({ ...prev, [invitationId]: accept ? "accept" : "decline" }));
    const res = await respondToInvitationAction(invitationId, accept);
    setInviteBusy((prev) => {
      const copy = { ...prev };
      delete copy[invitationId];
      return copy;
    });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setResolvedInvites((prev) => ({ ...prev, [invitationId]: accept ? "accepted" : "declined" }));
    toast.success(accept ? `Joined ${groupName}!` : "Invitation declined.");
    if (accept && res.data.groupId) {
      router.push(`/groups/${res.data.groupId}`);
    } else {
      router.refresh();
    }
  };

  React.useEffect(() => {
    if (!prefState) return;
    if (prefState.ok) toast.success("Notification preferences saved.");
    else toast.error(prefState.error);
  }, [prefState]);

  const handleMarkAll = async () => {
    if (busy) return;
    setBusy(true);
    const res = await markAllNotificationsReadAction();
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success("All notifications marked as read.");
    router.refresh();
  };

  const handleMarkOne = async (id: string) => {
    if (busyItemId === id) return;
    setBusyItemId(id);
    const res = await markNotificationReadAction(id);
    setBusyItemId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    router.refresh();
  };

  const handleEnablePush = async () => {
    if (enablingPush) return;
    setPushMessage(null);
    if (
      typeof window === "undefined" ||
      !("Notification" in window) ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window)
    ) {
      const msg = "Web Push isn't supported in this browser. In-app alerts remain active.";
      setPushMessage(msg);
      toast.info(msg);
      return;
    }
    if (!pushConfigured || !vapidPublicKey) {
      const msg =
        "Web Push isn't configured on the server yet (missing VAPID keys). In-app notifications remain fully active.";
      setPushMessage(msg);
      toast.info(msg);
      return;
    }

    setEnablingPush(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        const msg = "Notification permission not granted. You won't be prompted again.";
        setPushMessage(msg);
        toast.info(msg);
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        const msg = "Could not read browser push subscription.";
        setPushMessage(msg);
        toast.error(msg);
        return;
      }
      const res = await savePushSubscriptionAction({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        userAgent: navigator.userAgent,
      });
      const msg = res.ok ? (res.message ?? "Push notifications enabled.") : res.error;
      setPushMessage(msg);
      if (res.ok) toast.success(msg);
      else toast.error(msg);
      router.refresh();
    } catch {
      const msg = "Could not subscribe to Web Push right now.";
      setPushMessage(msg);
      toast.error(msg);
    } finally {
      setEnablingPush(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge variant={unreadCount > 0 ? "warm" : "default"}>{unreadCount} unread</Badge>
        {unreadCount > 0 ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            aria-busy={busy ? true : undefined}
            onClick={() => void handleMarkAll()}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {busy ? "Marking…" : "Mark all read"}
          </Button>
        ) : null}
      </div>

      {/* Feed */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Recent notifications</CardTitle>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-ink-muted">
              <BellOff className="h-6 w-6 text-ink-subtle" aria-hidden="true" />
              <span>You&apos;re all caught up.</span>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((item) => {
                const invite = item.invite;
                const localInviteStatus = invite ? resolvedInvites[invite.invitationId] : undefined;
                const effectiveInviteStatus = localInviteStatus ?? invite?.status;
                const isInvitePending =
                  invite &&
                  effectiveInviteStatus === "pending" &&
                  new Date(invite.expiresAt).getTime() > renderNow;
                const invActionBusy = invite ? inviteBusy[invite.invitationId] : undefined;

                return (
                  <li
                    key={item.id}
                    className={`flex flex-col gap-2.5 py-3 sm:flex-row sm:items-start sm:justify-between ${
                      item.isRead && !isInvitePending ? "opacity-75" : ""
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      {invite ? (
                        <Avatar src={invite.inviterAvatarUrl} name={invite.inviterName} size="sm" />
                      ) : null}
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          {!item.isRead ? (
                            <span
                              className="h-2 w-2 shrink-0 rounded-full bg-accent"
                              aria-label="Unread"
                            />
                          ) : null}
                          {item.href ? (
                            <Link
                              href={item.href}
                              className="truncate text-sm font-medium text-ink hover:text-accent"
                            >
                              {item.title}
                            </Link>
                          ) : (
                            <span className="truncate text-sm font-medium text-ink">
                              {item.title}
                            </span>
                          )}
                        </div>
                        {item.body ? <p className="text-xs text-ink-muted">{item.body}</p> : null}
                        <div className="flex flex-wrap items-center gap-2">
                          <time className="text-[11px] text-ink-subtle">
                            {formatRelativeTime(item.createdAt)}
                          </time>
                          {invite &&
                          effectiveInviteStatus &&
                          effectiveInviteStatus !== "pending" ? (
                            <Badge
                              variant={effectiveInviteStatus === "accepted" ? "accent" : "outline"}
                            >
                              {effectiveInviteStatus === "rejected"
                                ? "Declined"
                                : effectiveInviteStatus.charAt(0).toUpperCase() +
                                  effectiveInviteStatus.slice(1)}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {isInvitePending && invite ? (
                      <div className="flex shrink-0 items-center gap-1.5 pl-10 sm:pl-0">
                        <Button
                          size="sm"
                          disabled={Boolean(invActionBusy)}
                          aria-busy={invActionBusy === "accept" ? true : undefined}
                          onClick={() =>
                            void handleRespondInvite(invite.invitationId, invite.groupName, true)
                          }
                        >
                          {invActionBusy === "accept" ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              Accepting…
                            </>
                          ) : (
                            <>
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              Accept
                            </>
                          )}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={Boolean(invActionBusy)}
                          aria-busy={invActionBusy === "decline" ? true : undefined}
                          onClick={() =>
                            void handleRespondInvite(invite.invitationId, invite.groupName, false)
                          }
                        >
                          {invActionBusy === "decline" ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              Declining…
                            </>
                          ) : (
                            <>
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              Decline
                            </>
                          )}
                        </Button>
                      </div>
                    ) : !item.isRead ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 shrink-0 text-xs"
                        disabled={busyItemId === item.id}
                        aria-busy={busyItemId === item.id ? true : undefined}
                        onClick={() => void handleMarkOne(item.id)}
                      >
                        {busyItemId === item.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : null}
                        {busyItemId === item.id ? "Marking…" : "Mark read"}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Preferences & Web Push */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Notification preferences</CardTitle>
          <CardDescription className="text-xs">
            Choose which alerts you receive and optionally enable Web Push on this device.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form action={prefAction} className="space-y-3">
            {prefState?.ok ? (
              <p className="text-xs text-accent">{prefState.message}</p>
            ) : prefState && !prefState.ok ? (
              <p className="text-xs text-destructive">{prefState.error}</p>
            ) : null}

            <div className="grid gap-2.5 sm:grid-cols-2">
              {[
                {
                  name: "messagesEnabled",
                  label: "New chat messages",
                  checked: preferences.messagesEnabled,
                },
                {
                  name: "repliesMentionsEnabled",
                  label: "Replies & mentions",
                  checked: preferences.repliesMentionsEnabled,
                },
                {
                  name: "invitesEnabled",
                  label: "Group invitations",
                  checked: preferences.invitesEnabled,
                },
                {
                  name: "outingUpdatesEnabled",
                  label: "Outing announcements & changes",
                  checked: preferences.outingUpdatesEnabled,
                },
                {
                  name: "tasksEnabled",
                  label: "Tasks & preparation updates",
                  checked: preferences.tasksEnabled,
                },
                {
                  name: "expensesEnabled",
                  label: "Expense & settlement updates",
                  checked: preferences.expensesEnabled,
                },
                {
                  name: "pushEnabled",
                  label: "Allow Web Push delivery",
                  checked: preferences.pushEnabled,
                },
              ].map((opt) => (
                <label
                  key={opt.name}
                  className="flex cursor-pointer items-center gap-2 text-sm text-ink"
                >
                  <input
                    type="checkbox"
                    name={opt.name}
                    defaultChecked={opt.checked}
                    className="h-4 w-4 accent-accent"
                  />
                  {opt.label}
                </label>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <Button type="submit" size="sm" disabled={isSavingPrefs}>
                {isSavingPrefs ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Save preferences
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleEnablePush()}
                disabled={!pushConfigured || enablingPush}
                aria-busy={enablingPush ? true : undefined}
              >
                {enablingPush ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {!pushConfigured
                  ? "Web Push not configured"
                  : enablingPush
                    ? "Enabling…"
                    : hasPushSubscription
                      ? "Refresh device push"
                      : "Enable push on this device"}
              </Button>
            </div>
            {pushMessage ? <p className="text-xs text-ink-muted">{pushMessage}</p> : null}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
