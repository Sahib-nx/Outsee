"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Archive, Ban, CheckCircle2, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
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
  const [isPending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const options: { value: OutingRsvpStatus; label: string }[] = [
    { value: "going", label: "Going" },
    { value: "maybe", label: "Maybe" },
    { value: "declined", label: "Can't make it" },
  ];

  const handleSelect = (status: OutingRsvpStatus) => {
    setError(null);
    startTransition(async () => {
      const result = await setOutingRsvpAction(outingId, status);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <Button
            key={option.value}
            size="sm"
            variant={currentRsvp === option.value ? "primary" : "outline"}
            disabled={isPending}
            onClick={() => handleSelect(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

export function OutingStatusActions({
  outingId,
  status,
}: {
  outingId: string;
  status: OutingStatus;
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const update = (next: OutingStatus) => {
    setError(null);
    startTransition(async () => {
      const result = await changeOutingStatusAction(outingId, next);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {status === "planned" ? (
          <Button size="sm" disabled={isPending} onClick={() => update("confirmed")}>
            {isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Confirm outing
          </Button>
        ) : null}

        {status === "confirmed" ? (
          <Button size="sm" disabled={isPending} onClick={() => update("completed")}>
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Mark completed
          </Button>
        ) : null}

        {status !== "cancelled" && status !== "archived" ? (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => update("cancelled")}
            className="text-destructive hover:text-destructive"
          >
            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
            Cancel
          </Button>
        ) : null}

        {status !== "archived" ? (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => update("archived")}
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            Archive
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => update("planned")}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Restore
          </Button>
        )}
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
