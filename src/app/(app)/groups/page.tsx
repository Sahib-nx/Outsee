import Link from "next/link";
import { MailOpen, Plus, Users } from "lucide-react";
import { SetupBanner } from "@/components/layout/setup-banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { GroupCard } from "@/features/groups/components/group-card";
import { InvitationCard } from "@/features/groups/components/invitation-card";
import { getMyPendingInvitations, getUserGroups } from "@/features/groups/queries";
import { isSupabaseConfigured } from "@/lib/env";

export const metadata = {
  title: "Groups",
};

export default async function GroupsPage() {
  const configured = isSupabaseConfigured();
  const [groups, invitations] = configured
    ? await Promise.all([getUserGroups(50), getMyPendingInvitations(20)])
    : [[], []];

  return (
    <div className="space-y-6">
      {!configured ? <SetupBanner /> : null}

      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-ink">Groups</h1>
          <p className="text-sm text-ink-muted">
            Your private crews and future public communities.
          </p>
        </div>

        <Button asChild size="sm">
          <Link href="/groups/new" prefetch>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New group
          </Link>
        </Button>
      </header>

      {invitations.length > 0 ? (
        <section aria-labelledby="group-invites-heading" className="space-y-3">
          <div className="flex items-center gap-2">
            <MailOpen className="h-4 w-4 text-warm" aria-hidden="true" />
            <h2 id="group-invites-heading" className="text-sm font-semibold text-ink">
              Invitations waiting for you
            </h2>
          </div>
          <div className="space-y-2.5">
            {invitations.map((invite) => (
              <InvitationCard key={invite.id} invitation={invite} />
            ))}
          </div>
        </section>
      ) : null}

      <section aria-labelledby="my-groups-heading" className="space-y-3">
        <h2 id="my-groups-heading" className="text-sm font-semibold text-ink">
          Your groups ({groups.length})
        </h2>

        {groups.length === 0 ? (
          <EmptyState
            icon={Users}
            title="Start your first group"
            description="Create a private group for your friends or family, invite them by email, and plan outings together."
            action={
              <Button asChild size="sm">
                <Link href="/groups/new">Create a group</Link>
              </Button>
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {groups.map((group) => (
              <GroupCard key={group.id} group={group} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
