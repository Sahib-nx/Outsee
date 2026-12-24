"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { convertMessageToAction } from "@/features/chat/actions";
import { suggestActionFromMessage } from "@/features/chat/action-suggestions";
import type { MessageActionType } from "@/types/database";

interface ActionConvertDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  messageId: string;
  messageBody: string;
  conversationId: string;
  outingId: string;
}

export function ActionConvertDialog({
  open,
  onOpenChange,
  messageId,
  messageBody,
  conversationId,
  outingId,
}: ActionConvertDialogProps) {
  const router = useRouter();
  const suggestion = React.useMemo(() => suggestActionFromMessage(messageBody), [messageBody]);
  const [actionType, setActionType] = React.useState<MessageActionType>(
    suggestion?.actionType ?? "task",
  );
  const [title, setTitle] = React.useState(suggestion?.suggestedTitle ?? messageBody.slice(0, 100));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await convertMessageToAction({
      messageId,
      conversationId,
      outingId,
      actionType,
      title,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onOpenChange(false);
    router.push(`/outings/${outingId}?tab=${res.data.redirectTab}`);
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            Convert message into action
          </DialogTitle>
          <DialogDescription>
            Confirm before creating an outing record. Financial transactions are never created
            automatically.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleConfirm} className="mt-4 space-y-4">
          <div className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-ink-muted">
            &ldquo;{messageBody.slice(0, 180)}&rdquo;
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive"
            >
              {error}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="convert-type" className="text-xs">
              Action type
            </Label>
            <Select
              id="convert-type"
              value={actionType}
              onChange={(e) => setActionType(e.target.value as MessageActionType)}
            >
              <option value="equipment_item">Equipment item</option>
              <option value="food_item">Food &amp; supplies item</option>
              <option value="checklist_item">Checklist item</option>
              <option value="task">Task / schedule note</option>
              <option value="expense_draft">Expense draft (confirm in Expenses tab)</option>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="convert-title" className="text-xs">
              Title
            </Label>
            <Input
              id="convert-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={140}
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {actionType === "expense_draft" ? "Open Expenses tab" : "Confirm & create"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
