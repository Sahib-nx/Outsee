import Link from "next/link";
import { ArrowRight, CalendarPlus, Compass, MailOpen, Plus, Users } from "lucide-react";
import { SetupBanner } from "@/components/layout/setup-banner";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { getDashboardData } from "@/features/dashboard/queries";
import { GroupCard } from "@/features/groups/components/group-card";
import { InvitationCard } from "@/features/groups/components/invitation-card";
import { OutingCard } from "@/features/outings/components/outing-card";
import { getMyProfile } from "@/features/profile/queries";
import { formatRelativeTime } from "@/lib/utils";

export const metadata = {
  title: "Dashboard",
};

export default async function DashboardPage() {
  const [profile, data] = await Promise.all([getMyProfile(), getDashboardData()]);
  const firstName = profile?.display_name?.split(" ")[0] ?? null;

  return (
    <div className="space-y-6">
      {!data.configured ? <SetupBanner /> : null}

      <InstallPrompt />

      {/* Header & quick actions */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            {firstName ? `Hey, ${firstName}` : "Your basecamp"}
          </h1>
          <p className="text-sm text-ink-muted">
            Upcoming outings, your groups, and real activity at a glance.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm">
            <Link href="/outings/new" prefetch>
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              Create outing
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href="/groups/new" prefetch>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create group
            </Link>
          </Button>
        </div>
      </header>

      {/* Pending Invitations */}
      {data.pendingInvitations.length > 0 ? (
        <section aria-labelledby="pending-invites-heading" className="space-y-3">
          <div className="flex items-center gap-2">
            <MailOpen className="h-4 w-4 text-warm" aria-hidden="true" />
            <h2 id="pending-invites-heading" className="text-sm font-semibold text-ink">
              Pending invitations
            </h2>
          </div>
          <div className="space-y-2.5">
            {data.pendingInvitations.map((invite) => (
              <InvitationCard key={invite.id} invitation={invite} />
            ))}
          </div>
        </section>
      ) : null}

      {/* Upcoming Outings */}
      <section aria-labelledby="upcoming-outings-heading" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="upcoming-outings-heading" className="text-base font-semibold text-ink">
            Upcoming outings
          </h2>
          {data.upcomingOutings.length > 0 ? (
            <Link
              href="/outings"
              prefetch
              className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
            >
              View all
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          ) : null}
        </div>

        {data.upcomingOutings.length === 0 ? (
          <EmptyState
            icon={Compass}
            title="No upcoming outings yet"
            description="Create a group and plan your first trek, picnic, camping trip, or road trip."
            action={
              <>
                <Button asChild size="sm">
                  <Link href="/outings/new">Plan an outing</Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href="/groups/new">Create a group</Link>
                </Button>
              </>
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {data.upcomingOutings.map((outing) => (
              <OutingCard key={outing.id} outing={outing} />
            ))}
          </div>
        )}
      </section>

      {/* Recent Groups & Activity */}
      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        <section aria-labelledby="recent-groups-heading" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 id="recent-groups-heading" className="text-base font-semibold text-ink">
              Your groups
            </h2>
            {data.recentGroups.length > 0 ? (
              <Link
                href="/groups"
                prefetch
                className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
              >
                Manage
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            ) : null}
          </div>

          {data.recentGroups.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No groups yet"
              description="Groups keep your friends, family, or adventure crew organized together."
              action={
                <Button asChild size="sm">
                  <Link href="/groups/new">Create your first group</Link>
                </Button>
              }
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {data.recentGroups.map((group) => (
                <GroupCard key={group.id} group={group} />
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby="recent-activity-heading" className="space-y-3">
          <h2 id="recent-activity-heading" className="text-base font-semibold text-ink">
            Recent activity
          </h2>

          {data.recentActivity.length === 0 ? (
            <Card className="p-5 text-sm text-ink-muted">
              Activity from your groups, invitations, and outings will appear here as you plan.
            </Card>
          ) : (
            <Card className="divide-y divide-border overflow-hidden">
              {data.recentActivity.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  prefetch
                  className="flex items-start justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-muted/70"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{item.title}</p>
                    <p className="truncate text-xs text-ink-muted">{item.subtitle}</p>
                  </div>
                  <time className="shrink-0 text-[11px] text-ink-subtle">
                    {formatRelativeTime(item.timestamp)}
                  </time>
                </Link>
              ))}
            </Card>
          )}
        </section>
      </div>
    </div>
  );
}
