"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { createOutingAction, updateOutingAction } from "@/features/outings/actions";
import { ACTIVITY_TYPES } from "@/features/outings/constants";
import type { OutingActivityType } from "@/types/database";

interface GroupOption {
  id: string;
  name: string;
}

interface OutingFormProps {
  mode: "create" | "edit";
  groups?: GroupOption[];
  defaultGroupId?: string;
  outing?: {
    id: string;
    title: string;
    description: string | null;
    activityType: OutingActivityType;
    proposedDate: string | null;
    endDate: string | null;
    destinationName: string | null;
  };
  cancelHref: string;
}

export function OutingForm({
  mode,
  groups = [],
  defaultGroupId,
  outing,
  cancelHref,
}: OutingFormProps) {
  const [createState, createAction, isCreating] = React.useActionState(createOutingAction, null);
  const [editState, editAction, isEditing] = React.useActionState(updateOutingAction, null);

  const state = mode === "create" ? createState : editState;
  const action = mode === "create" ? createAction : editAction;
  const isPending = mode === "create" ? isCreating : isEditing;

  return (
    <form action={action} className="space-y-5">
      {mode === "edit" && outing ? <input type="hidden" name="outingId" value={outing.id} /> : null}

      {state && !state.ok ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-sm text-destructive"
        >
          {state.error}
        </div>
      ) : null}

      {mode === "edit" && state?.ok ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-accent/25 bg-accent-soft px-3.5 py-2.5 text-sm text-accent"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{state.message ?? "Outing updated."}</span>
        </div>
      ) : null}

      {mode === "create" ? (
        <div className="space-y-1.5">
          <Label htmlFor="outing-group">Group</Label>
          <Select
            id="outing-group"
            name="groupId"
            defaultValue={defaultGroupId ?? groups[0]?.id ?? ""}
            required
          >
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </Select>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="outing-title">Outing name</Label>
        <Input
          id="outing-title"
          name="title"
          defaultValue={outing?.title ?? ""}
          placeholder="Sunrise Ridge Trek"
          required
          minLength={2}
          maxLength={120}
        />
        {state && !state.ok && state.fieldErrors?.title?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.title[0]}</p>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="outing-activity">Activity type</Label>
          <Select
            id="outing-activity"
            name="activityType"
            defaultValue={outing?.activityType ?? "trekking"}
          >
            {ACTIVITY_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="outing-destination">Destination (optional)</Label>
          <Input
            id="outing-destination"
            name="destinationName"
            defaultValue={outing?.destinationName ?? ""}
            placeholder="Triund Ridge, Himachal"
            maxLength={160}
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="outing-date">Proposed start date (optional)</Label>
          <Input
            id="outing-date"
            name="proposedDate"
            type="date"
            defaultValue={outing?.proposedDate ?? ""}
          />
          {state && !state.ok && state.fieldErrors?.proposedDate?.[0] ? (
            <p className="text-xs text-destructive">{state.fieldErrors.proposedDate[0]}</p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="outing-end-date">End date (optional)</Label>
          <Input
            id="outing-end-date"
            name="endDate"
            type="date"
            defaultValue={outing?.endDate ?? ""}
          />
          {state && !state.ok && state.fieldErrors?.endDate?.[0] ? (
            <p className="text-xs text-destructive">{state.fieldErrors.endDate[0]}</p>
          ) : null}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="outing-description">Description (optional)</Label>
        <Textarea
          id="outing-description"
          name="description"
          defaultValue={outing?.description ?? ""}
          placeholder="Meeting point, route notes, or vibe for this outing…"
          maxLength={2000}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="submit" disabled={isPending}>
          {isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {mode === "create" ? "Creating…" : "Saving…"}
            </>
          ) : mode === "create" ? (
            "Create outing"
          ) : (
            "Save changes"
          )}
        </Button>
        <Button asChild variant="ghost">
          <Link href={cancelHref}>Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
