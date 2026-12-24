"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Archive, Ban, CheckCircle2, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { changeOutingStatusAction, setOutingRsvpAction } from "@/features/outings/actions";
import type { OutingRsvpStatus, OutingStatus } from "@/types/database";

export function OutingRsvpControls({
  outingId,
  currentRsvp,
}: {
  outingId: string;
  currentRsvp: OutingRsvpStatus | null;
}) {
  const router = useRouter();
  const [optimisticRsvp, setOptimisticRsvp] = React.useState<OutingRsvpStatus | null>(null);
  const [pendingValue, setPendingValue] = React.useState<OutingRsvpStatus | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const displayedRsvp = optimisticRsvp ?? currentRsvp;

  const options: { value: OutingRsvpStatus; label: string }[] = [
    { value: "going", label: "Going" },
    { value: "maybe", label: "Maybe" },
    { value: "declined", label: "Can't make it" },
  ];

  const handleSelect = async (status: OutingRsvpStatus) => {
    if (pendingValue !== null) return;
    setError(null);
    setOptimisticRsvp(status);
    setPendingValue(status);
    const result = await setOutingRsvpAction(outingId, status);
    setPendingValue(null);
    if (!result.ok) {
      setOptimisticRsvp(null);
      setError(result.error);
      toast.error(result.error);
      return;
    }
    toast.success(
      status === "going"
        ? "RSVP saved: Going!"
        : status === "maybe"
          ? "RSVP saved: Maybe."
          : "RSVP saved: Can't make it.",
    );
    router.refresh();
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const isSelected = displayedRsvp === option.value;
          const isThisPending = pendingValue === option.value;
          return (
            <Button
              key={option.value}
              size="sm"
              variant={isSelected ? "primary" : "outline"}
              disabled={pendingValue !== null}
              aria-pressed={isSelected}
              aria-busy={isThisPending ? true : undefined}
              onClick={() => void handleSelect(option.value)}
            >
              {isThisPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : null}
              {option.label}
            </Button>
          );
        })}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const STATUS_PENDING_LABELS: Record<OutingStatus, string> = {
  planned: "Reopening…",
  confirmed: "Confirming…",
  completed: "Completing…",
  cancelled: "Cancelling…",
  archived: "Archiving…",
};

export function OutingStatusActions({
  outingId,
  status,
}: {
  outingId: string;
  status: OutingStatus;
}) {
  const router = useRouter();
  const [pendingStatus, setPendingStatus] = React.useState<OutingStatus | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const update = async (next: OutingStatus) => {
    if (pendingStatus !== null) return;
    setError(null);
    setPendingStatus(next);
    const result = await changeOutingStatusAction(outingId, next);
    setPendingStatus(null);
    if (!result.ok) {
      setError(result.error);
      toast.error(result.error);
      return;
    }
    toast.success(`Outing marked as ${next}.`);
    router.refresh();
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {status === "planned" ? (
          <Button
            size="sm"
            disabled={pendingStatus !== null}
            aria-busy={pendingStatus === "confirmed" ? true : undefined}
            onClick={() => void update("confirmed")}
          >
            {pendingStatus === "confirmed" ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {STATUS_PENDING_LABELS.confirmed}
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Confirm outing
              </>
            )}
          </Button>
        ) : null}

        {status === "confirmed" ? (
          <Button
            size="sm"
            disabled={pendingStatus !== null}
            aria-busy={pendingStatus === "completed" ? true : undefined}
            onClick={() => void update("completed")}
          >
            {pendingStatus === "completed" ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {STATUS_PENDING_LABELS.completed}
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Mark completed
              </>
            )}
          </Button>
        ) : null}

        {status !== "cancelled" && status !== "archived" ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pendingStatus !== null}
            aria-busy={pendingStatus === "cancelled" ? true : undefined}
            onClick={() => void update("cancelled")}
            className="text-destructive hover:text-destructive"
          >
            {pendingStatus === "cancelled" ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {STATUS_PENDING_LABELS.cancelled}
              </>
            ) : (
              <>
                <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                Cancel
              </>
            )}
          </Button>
        ) : null}

        {status !== "archived" ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pendingStatus !== null}
            aria-busy={pendingStatus === "archived" ? true : undefined}
            onClick={() => void update("archived")}
          >
            {pendingStatus === "archived" ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {STATUS_PENDING_LABELS.archived}
              </>
            ) : (
              <>
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                Archive
              </>
            )}
          </Button>
        ) : null}

        {status === "cancelled" || status === "archived" ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pendingStatus !== null}
            aria-busy={pendingStatus === "planned" ? true : undefined}
            onClick={() => void update("planned")}
          >
            {pendingStatus === "planned" ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {STATUS_PENDING_LABELS.planned}
              </>
            ) : (
              <>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reopen
              </>
            )}
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
