"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { respondToInvitationAction } from "@/features/groups/actions";
import type { PendingInvitationItem } from "@/features/groups/queries";

export function InvitationCard({ invitation }: { invitation: PendingInvitationItem }) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const handleRespond = (accept: boolean) => {
    setError(null);
    startTransition(async () => {
      const result = await respondToInvitationAction(invitation.id, accept);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (accept && result.data.groupId) {
        router.push(`/groups/${result.data.groupId}`);
      } else {
        router.refresh();
      }
    });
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
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" disabled={isPending} onClick={() => handleRespond(true)}>
            {isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Accept
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => handleRespond(false)}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Decline
          </Button>
        </div>
      </div>
    </Card>
  );
}
