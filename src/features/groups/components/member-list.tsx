"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { updateMemberRoleAction } from "@/features/groups/actions";
import type { GroupMemberItem } from "@/features/groups/queries";
import type { GroupRole } from "@/types/database";

interface MemberListProps {
  groupId: string;
  members: GroupMemberItem[];
  currentUserId: string;
  currentUserRole: GroupRole;
}

export function MemberList({ groupId, members, currentUserId, currentUserRole }: MemberListProps) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const isOwner = currentUserRole === "owner";
  const ownerCount = members.filter((m) => m.role === "owner").length;

  const handleRoleChange = async (targetUserId: string, nextRole: GroupRole) => {
    setError(null);
    setBusyId(targetUserId);
    const result = await updateMemberRoleAction(groupId, targetUserId, nextRole);
    setBusyId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  };

  return (
    <div className="space-y-3">
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
        >
          {error}
        </div>
      ) : null}

      <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
        {members.map((member) => {
          const isMe = member.userId === currentUserId;
          const isOnlyOwner = member.role === "owner" && ownerCount <= 1;
          const canEditRole = isOwner && !isOnlyOwner;

          return (
            <li
              key={member.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <Avatar src={member.avatarUrl} name={member.displayName} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-ink">
                    {member.displayName}{" "}
                    {isMe ? (
                      <span className="text-xs font-normal text-ink-muted">(you)</span>
                    ) : null}
                  </p>
                </div>
              </div>

              {canEditRole ? (
                <div className="w-28">
                  <Select
                    aria-label={`Role for ${member.displayName}`}
                    value={member.role}
                    disabled={busyId === member.userId}
                    onChange={(e) => handleRoleChange(member.userId, e.target.value as GroupRole)}
                    className="h-8 text-xs"
                  >
                    <option value="owner">Owner</option>
                    <option value="admin">Admin</option>
                    <option value="member">Member</option>
                  </Select>
                </div>
              ) : (
                <Badge variant={member.role === "owner" ? "accent" : "default"}>
                  {member.role.charAt(0).toUpperCase() + member.role.slice(1)}
                </Badge>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
