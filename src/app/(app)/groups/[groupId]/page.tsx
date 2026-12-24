import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarPlus, Compass, Globe, Lock, MessageSquare } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { DeletedRecordState } from "@/components/layout/deleted-record-state";
import { DeleteEntityMenu } from "@/features/deletion/components/delete-entity-menu";
import { getDeletedRecordForCaller } from "@/features/deletion/queries";
import { GroupAiSettingsCard } from "@/features/ai/components/group-ai-settings-card";
import { getGroupAiSettings } from "@/features/ai/queries";
import { EditGroupDialog } from "@/features/groups/components/edit-group-dialog";
import {
  LeaveGroupButton,
  RevokeInviteButton,
} from "@/features/groups/components/group-settings-actions";
import { InviteMemberForm } from "@/features/groups/components/invite-member-form";
import { MemberList } from "@/features/groups/components/member-list";
import { canInviteMembers, canLeaveGroup } from "@/features/groups/permissions";
import { getGroupDetail } from "@/features/groups/queries";
import { OutingCard } from "@/features/outings/components/outing-card";
import { getMyOutings } from "@/features/outings/queries";
import { getCurrentUser } from "@/lib/supabase/server";
import { formatDate } from "@/lib/utils";

export const metadata = {
  title: "Group",
};

export default async function GroupDetailPage({
  params,
}: {
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = await params;
  const [user, group, outings, aiSettings] = await Promise.all([
    getCurrentUser(),
    getGroupDetail(groupId),
    getMyOutings({ groupId, includeArchived: true, limit: 30 }),
    getGroupAiSettings(groupId),
  ]);

  if (!user) {
    notFound();
  }
  if (!group) {
    const tombstone = await getDeletedRecordForCaller("group", groupId);
    if (tombstone) {
      return (
        <DeletedRecordState
          entityType="group"
          title={tombstone.title}
          backHref="/groups"
          backLabel="Back to groups"
        />
      );
    }
    notFound();
  }

  const ownerCount = group.members.filter((m) => m.role === "owner").length;
  const leaveCheck = canLeaveGroup(group.myRole, ownerCount, group.members.length);
  const canInvite = canInviteMembers(group.myRole);

  return (
    <div className="space-y-6">
      <Link
        href="/groups"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to groups
      </Link>

      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">
              {group.emoji ? (
                <span className="mr-2" aria-hidden="true">
                  {group.emoji}
                </span>
              ) : null}
              {group.name}
            </h1>
            <Badge variant="outline">
              {group.visibility === "public" ? (
                <>
                  <Globe className="h-3 w-3" aria-hidden="true" />
                  Public
                </>
              ) : (
                <>
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Private
                </>
              )}
            </Badge>
            <Badge variant="accent">
              {group.myRole.charAt(0).toUpperCase() + group.myRole.slice(1)}
            </Badge>
          </div>
          {group.description ? (
            <p className="max-w-2xl text-sm text-ink-muted">{group.description}</p>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href={`/groups/${group.id}/chat`} prefetch>
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              Chat
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href={`/outings/new?groupId=${group.id}`} prefetch>
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              New outing
            </Link>
          </Button>
          {canInvite ? (
            <EditGroupDialog
              groupId={group.id}
              initialName={group.name}
              initialEmoji={group.emoji}
              initialDescription={group.description}
              initialVisibility={group.visibility}
            />
          ) : null}
          <LeaveGroupButton
            groupId={group.id}
            groupName={group.name}
            disabledReason={leaveCheck.allowed ? undefined : leaveCheck.reason}
          />
          <DeleteEntityMenu
            entityType="group"
            entityId={group.id}
            entityName={group.name}
            isOwner={group.myRole === "owner"}
          />
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        {/* Group Outings */}
        <section aria-labelledby="group-outings-heading" className="space-y-3">
          <h2 id="group-outings-heading" className="text-base font-semibold text-ink">
            Outings ({outings.length})
          </h2>

          {outings.length === 0 ? (
            <EmptyState
              icon={Compass}
              title="No outings in this group yet"
              description="Kick things off by scheduling a trek, picnic, campout, or road trip."
              action={
                <Button asChild size="sm">
                  <Link href={`/outings/new?groupId=${group.id}`}>Create outing</Link>
                </Button>
              }
            />
          ) : (
            <div className="space-y-3">
              {outings.map((outing) => (
                <OutingCard key={outing.id} outing={outing} showGroup={false} />
              ))}
            </div>
          )}
        </section>

        {/* Members & Invitations */}
        <div className="space-y-5">
          <section aria-labelledby="group-members-heading" className="space-y-3">
            <h2 id="group-members-heading" className="text-base font-semibold text-ink">
              Members ({group.members.length})
            </h2>
            <MemberList
              groupId={group.id}
              members={group.members}
              currentUserId={user.id}
              currentUserRole={group.myRole}
            />
          </section>

          <GroupAiSettingsCard
            groupId={group.id}
            initialPersonality={aiSettings.personality}
            initialEnabled={aiSettings.enabledInChat}
            canEdit={canInvite}
          />

          {canInvite ? (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Invite a registered user</CardTitle>
                <CardDescription className="text-xs">
                  To protect user privacy, responses never confirm whether an email has an account.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <InviteMemberForm groupId={group.id} />

                {group.pendingInvites.length > 0 ? (
                  <div className="space-y-2 border-t border-border pt-3">
                    <h3 className="text-xs font-semibold text-ink-muted">Pending invitations</h3>
                    <ul className="space-y-2">
                      {group.pendingInvites.map((invite) => (
                        <li
                          key={invite.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-surface-muted px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink">
                              {invite.invitedUserName}
                            </p>
                            <p className="text-ink-muted">
                              {invite.role} · expires {formatDate(invite.expiresAt)}
                            </p>
                          </div>
                          <RevokeInviteButton invitationId={invite.id} groupId={group.id} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {group.recentInvites.length > 0 ? (
                  <div className="space-y-2 border-t border-border pt-3">
                    <h3 className="text-xs font-semibold text-ink-muted">Recent history</h3>
                    <ul className="space-y-2">
                      {group.recentInvites.map((invite) => (
                        <li
                          key={invite.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink">
                              {invite.invitedUserName}
                            </p>
                            <p className="text-ink-muted">
                              {invite.role} · {formatDate(invite.createdAt)}
                            </p>
                          </div>
                          <Badge
                            variant={
                              invite.status === "accepted"
                                ? "accent"
                                : invite.status === "rejected" || invite.status === "revoked"
                                  ? "warm"
                                  : "outline"
                            }
                            className="shrink-0 capitalize"
                          >
                            {invite.status === "rejected" ? "declined" : invite.status}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
