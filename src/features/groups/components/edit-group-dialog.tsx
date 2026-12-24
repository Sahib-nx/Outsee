"use client";

import * as React from "react";
import { CheckCircle2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { GroupEmojiField } from "@/components/ui/emoji-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { StatefulButton } from "@/components/ui/stateful-button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { updateGroupAction } from "@/features/groups/actions";
import type { GroupVisibility } from "@/types/database";

interface EditGroupDialogProps {
  groupId: string;
  initialName: string;
  initialEmoji?: string | null;
  initialDescription: string | null;
  initialVisibility: GroupVisibility;
}

export function EditGroupDialog({
  groupId,
  initialName,
  initialEmoji,
  initialDescription,
  initialVisibility,
}: EditGroupDialogProps) {
  const [state, action, isPending] = React.useActionState(updateGroupAction, null);
  const [emoji, setEmoji] = React.useState(initialEmoji ?? "");

  React.useEffect(() => {
    if (!state) return;
    if (state.ok) toast.success(state.message ?? "Group updated.");
    else toast.error(state.error);
  }, [state]);

  const btnState = isPending
    ? "pending"
    : state?.ok
      ? "success"
      : state && !state.ok
        ? "error"
        : "idle";

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          Edit
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit group</DialogTitle>
          <DialogDescription>
            Update the group emoji, name, description, or visibility.
          </DialogDescription>
        </DialogHeader>

        <form action={action} className="mt-4 space-y-4">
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
              className="flex items-center gap-2 rounded-lg border border-accent/25 bg-accent-soft px-3 py-2 text-xs text-accent"
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{state.message}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label>Group emoji (optional)</Label>
            <GroupEmojiField value={emoji} onChange={setEmoji} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-group-name">Group name</Label>
            <Input
              id="edit-group-name"
              name="name"
              defaultValue={initialName}
              required
              minLength={2}
              maxLength={80}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-group-description">Description</Label>
            <Textarea
              id="edit-group-description"
              name="description"
              defaultValue={initialDescription ?? ""}
              maxLength={500}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-group-visibility">Visibility</Label>
            <Select id="edit-group-visibility" name="visibility" defaultValue={initialVisibility}>
              <option value="private">Private — invite only</option>
              <option value="public">Public — ready for discovery</option>
            </Select>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <StatefulButton
              type="submit"
              size="sm"
              state={btnState}
              idleLabel="Save changes"
              pendingLabel="Saving…"
              successLabel="Saved"
              errorLabel="Retry save"
            />
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
