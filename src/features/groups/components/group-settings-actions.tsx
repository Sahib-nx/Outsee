"use client";

import * as React from "react";
import { Loader2, LogOut, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { leaveGroupAction, revokeInvitationAction } from "@/features/groups/actions";
import { toast } from "@/components/ui/toast";

export function LeaveGroupButton({
  groupId,
  groupName,
  disabledReason,
}: {
  groupId: string;
  groupName: string;
  disabledReason?: string;
}) {
  const [isPending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const handleLeave = () => {
    setError(null);
    startTransition(async () => {
      const result = await leaveGroupAction(groupId);
      if (result && !result.ok) {
        setError(result.error);
        toast.error(result.error);
      }
    });
  };

  return (
    <div className="space-y-2">
      <Dialog>
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" className="text-destructive hover:text-destructive">
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Leave group
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave {groupName}?</DialogTitle>
            <DialogDescription>
              {disabledReason
                ? disabledReason
                : "You will lose access to this group and its outings unless invited back."}
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p className="mt-3 rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <div className="mt-5 flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                Cancel
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              disabled={Boolean(disabledReason) || isPending}
              onClick={handleLeave}
            >
              {isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Leaving…
                </>
              ) : (
                "Leave group"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function RevokeInviteButton({
  invitationId,
  groupId,
}: {
  invitationId: string;
  groupId: string;
}) {
  const [isPending, startTransition] = React.useTransition();

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={isPending}
      onClick={() => {
        startTransition(async () => {
          const res = await revokeInvitationAction(invitationId, groupId);
          if (res.ok) toast.success("Invitation revoked.");
          else toast.error(res.error);
        });
      }}
      className="h-8 text-xs text-ink-muted hover:text-destructive"
    >
      {isPending ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : (
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      Revoke
    </Button>
  );
}
