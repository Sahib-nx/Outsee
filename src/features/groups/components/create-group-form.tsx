"use client";

import * as React from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GroupEmojiField } from "@/components/ui/emoji-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { createGroupAction } from "@/features/groups/actions";

export function CreateGroupForm() {
  const [state, action, isPending] = React.useActionState(createGroupAction, null);
  const [emoji, setEmoji] = React.useState("🥾");

  React.useEffect(() => {
    if (state && !state.ok) {
      toast.error(state.error);
    }
  }, [state]);

  return (
    <form action={action} className="space-y-5">
      {state && !state.ok ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-sm text-destructive"
        >
          {state.error}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label>Group emoji (optional)</Label>
        <GroupEmojiField value={emoji} onChange={setEmoji} />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="group-name">Group name</Label>
        <Input
          id="group-name"
          name="name"
          placeholder="Weekend Trail Crew"
          required
          minLength={2}
          maxLength={80}
        />
        {state && !state.ok && state.fieldErrors?.name?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.name[0]}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="group-description">Description (optional)</Label>
        <Textarea
          id="group-description"
          name="description"
          placeholder="What brings this crew together?"
          maxLength={500}
        />
        {state && !state.ok && state.fieldErrors?.description?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.description[0]}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="group-visibility">Visibility</Label>
        <Select id="group-visibility" name="visibility" defaultValue="private">
          <option value="private">Private — invite only</option>
          <option value="public">Public — ready for community discovery</option>
        </Select>
        <p className="text-xs text-ink-muted">
          Public community discovery launches in a future phase; private groups remain strictly
          members-only.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="submit" disabled={isPending} aria-busy={isPending ? true : undefined}>
          {isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Creating group…
            </>
          ) : (
            "Create group"
          )}
        </Button>
        <Button asChild variant="ghost">
          <Link href="/groups">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
