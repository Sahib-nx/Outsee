"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { respondToInvitationAction } from "@/features/groups/actions";
import type { PendingInvitationItem } from "@/features/groups/queries";

export function InvitationCard({ invitation }: { invitation: PendingInvitationItem }) {
  const router = useRouter();
  const [pendingAction, setPendingAction] = React.useState<"accept" | "decline" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const handleRespond = async (accept: boolean) => {
    if (pendingAction) return;
    setError(null);
    setPendingAction(accept ? "accept" : "decline");
    const result = await respondToInvitationAction(invitation.id, accept);
    if (!result.ok) {
      setPendingAction(null);
      setError(result.error);
      toast.error(result.error);
      return;
    }
    toast.success(accept ? `Joined ${invitation.groupName}!` : "Invitation declined.");
    if (accept && result.data.groupId) {
      router.push(`/groups/${result.data.groupId}`);
    } else {
      setPendingAction(null);
      router.refresh();
    }
  };

  return (
    <Card className="p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-ink">{invitation.groupName}</h3>
            <Badge variant="warm">Invite · {invitation.role}</Badge>
          </div>
          <p className="text-xs text-ink-muted">
            Invited by <span className="font-medium text-ink">{invitation.inviterName}</span>
          </p>
          {invitation.message ? (
            <p className="text-sm text-ink-muted">&ldquo;{invitation.message}&rdquo;</p>
          ) : null}
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="sm"
            disabled={pendingAction !== null}
            aria-busy={pendingAction === "accept" ? true : undefined}
            onClick={() => void handleRespond(true)}
          >
            {pendingAction === "accept" ? (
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
            disabled={pendingAction !== null}
            aria-busy={pendingAction === "decline" ? true : undefined}
            onClick={() => void handleRespond(false)}
          >
            {pendingAction === "decline" ? (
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
      </div>
    </Card>
  );
}
