"use client";

import * as React from "react";
import { CheckCircle2, Loader2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { inviteMemberAction } from "@/features/groups/actions";

export function InviteMemberForm({ groupId }: { groupId: string }) {
  const [state, action, isPending] = React.useActionState(inviteMemberAction, null);
  const formRef = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    if (state?.ok && state.data.status === "processed") {
      formRef.current?.reset();
    }
  }, [state]);

  return (
    <form ref={formRef} action={action} className="space-y-3">
      <input type="hidden" name="groupId" value={groupId} />

      {state && !state.ok ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
        >
          {state.error}
        </div>
      ) : null}

      {state?.ok ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-accent/25 bg-accent-soft px-3 py-2 text-xs text-accent"
        >
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{state.message}</span>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-[1fr_130px]">
        <div className="space-y-1">
          <Label htmlFor="invite-email" className="text-xs">
            Registered email address
          </Label>
          <Input
            id="invite-email"
            name="email"
            type="email"
            placeholder="friend@example.com"
            required
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="invite-role" className="text-xs">
            Role
          </Label>
          <Select id="invite-role" name="role" defaultValue="member">
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </Select>
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="invite-message" className="text-xs">
          Note (optional)
        </Label>
        <Input
          id="invite-message"
          name="message"
          placeholder="Join us for the next ridge hike!"
          maxLength={280}
        />
      </div>

      <Button type="submit" size="sm" disabled={isPending}>
        {isPending ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            Sending…
          </>
        ) : (
          <>
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Send invitation
          </>
        )}
      </Button>
    </form>
  );
}
