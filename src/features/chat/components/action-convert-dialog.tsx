"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, Sparkles, Wallet } from "lucide-react";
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
import { toast } from "@/components/ui/toast";
import { convertMessageToAction } from "@/features/chat/actions";
import { suggestActionFromMessage } from "@/features/chat/action-suggestions";
import { recordExpenseAction } from "@/features/expenses/actions";
import { EXPENSE_CATEGORIES } from "@/features/expenses/schemas";
import { useOutingWorkspace } from "@/features/outings/components/outing-workspace-context";
import type { PlanningMemberOption } from "@/features/planning/queries";
import type { ExpenseCategory, MessageActionType } from "@/types/database";

interface ActionConvertDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  messageId: string;
  messageBody: string;
  conversationId: string;
  outingId: string;
  members?: PlanningMemberOption[];
  currentUserId?: string;
}

export function ActionConvertDialog({
  open,
  onOpenChange,
  messageId,
  messageBody,
  conversationId,
  outingId,
  members = [],
  currentUserId,
}: ActionConvertDialogProps) {
  const router = useRouter();
  const workspace = useOutingWorkspace();
  const suggestion = React.useMemo(() => suggestActionFromMessage(messageBody), [messageBody]);
  const draft = suggestion?.expenseDraft;

  const initialPayerId = React.useMemo(() => {
    if (!draft?.payerHint) return "";
    if (draft.payerHint === "sender" && currentUserId) return currentUserId;
    const lowerHint = draft.payerHint.toLowerCase();
    const match = members.find(
      (m) =>
        m.displayName.toLowerCase() === lowerHint ||
        m.displayName.toLowerCase().split(" ")[0] === lowerHint,
    );
    return match?.userId ?? "";
  }, [draft, currentUserId, members]);

  const [actionType, setActionType] = React.useState<MessageActionType>(
    suggestion?.actionType ?? "task",
  );
  const [title, setTitle] = React.useState(suggestion?.suggestedTitle ?? messageBody.slice(0, 100));
  const [amount, setAmount] = React.useState(draft?.amount ?? "");
  const [category, setCategory] = React.useState<ExpenseCategory>(draft?.category ?? "other");
  const [payerId, setPayerId] = React.useState(initialPayerId);
  const [expenseDate, setExpenseDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const missingAmount = actionType === "expense_draft" && !amount.trim();
  const missingPayer = actionType === "expense_draft" && !payerId;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);

    if (actionType === "expense_draft") {
      const parsedAmount = Number(amount.replace(/,/g, ""));
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        setError("Enter a valid positive amount before adding this expense.");
        return;
      }
      if (!payerId) {
        setError("Select who paid for this expense — Outsee never invents a payer.");
        return;
      }

      const splitMemberIds =
        members.length > 0
          ? members.map((m) => m.userId)
          : currentUserId
            ? [currentUserId]
            : [payerId];

      setBusy(true);
      const fd = new FormData();
      fd.set("outingId", outingId);
      fd.set("description", title.trim());
      fd.set("amount", String(parsedAmount));
      fd.set("currencyCode", draft?.currencyCode ?? "INR");
      fd.set("category", category);
      fd.set("splitMethod", "equal");
      fd.set("expenseDate", expenseDate);
      fd.set("notes", `Added from chat: "${messageBody.slice(0, 140)}"`);
      // Deterministic clientRequestId prevents duplicate expenses on retries
      fd.set("clientRequestId", `msg-expense-${messageId}`);
      fd.set("payersJson", JSON.stringify([{ userId: payerId, amount: String(parsedAmount) }]));
      fd.set(
        "sharesJson",
        JSON.stringify(splitMemberIds.map((uid) => ({ userId: uid, included: true, value: "" }))),
      );

      const expRes = await recordExpenseAction(null, fd);
      if (!expRes.ok) {
        setBusy(false);
        setError(expRes.error);
        return;
      }

      // Link original message to the created expense record
      await convertMessageToAction({
        messageId,
        conversationId,
        outingId,
        actionType: "expense_draft",
        title: title.trim(),
        targetId: expRes.data.expenseId,
      }).catch(() => undefined);

      setBusy(false);
      toast.success("Expense added to outing.");
      onOpenChange(false);

      if (workspace) {
        void workspace.refreshSection("expenses", { alsoInvalidate: ["overview"] });
        workspace.switchTab("expenses");
      } else {
        router.push(`/outings/${outingId}?tab=expenses`);
        router.refresh();
      }
      return;
    }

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
    toast.success(res.data.message);
    onOpenChange(false);
    if (workspace) {
      const targetTab = res.data.redirectTab as
        "equipment" | "food" | "checklists" | "tasks" | "expenses";
      void workspace.refreshSection(targetTab, { alsoInvalidate: ["overview"] });
      workspace.switchTab(targetTab);
    } else {
      router.push(`/outings/${outingId}?tab=${res.data.redirectTab}`);
      router.refresh();
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {actionType === "expense_draft" ? (
              <Wallet className="h-4 w-4 text-accent" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            )}
            {actionType === "expense_draft"
              ? "Review expense draft"
              : "Convert message into action"}
          </DialogTitle>
          <DialogDescription>
            Confirm before saving. Outsee never creates expenses or tasks automatically.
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
              onChange={(e) => {
                setActionType(e.target.value as MessageActionType);
                setError(null);
              }}
            >
              <option value="expense_draft">Expense draft</option>
              <option value="equipment_item">Equipment item</option>
              <option value="food_item">Food &amp; supplies item</option>
              <option value="checklist_item">Checklist item</option>
              <option value="task">Task / schedule note</option>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="convert-title" className="text-xs">
              {actionType === "expense_draft" ? "Description" : "Title"}
            </Label>
            <Input
              id="convert-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={140}
            />
          </div>

          {actionType === "expense_draft" ? (
            <div className="space-y-3 rounded-lg border border-border bg-surface-muted/30 p-3">
              {missingAmount || missingPayer ? (
                <p className="flex items-start gap-1.5 text-xs text-warm">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Please confirm{" "}
                    {[missingAmount ? "amount" : null, missingPayer ? "who paid" : null]
                      .filter(Boolean)
                      .join(" and ")}{" "}
                    before adding.
                  </span>
                </p>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="draft-amount" className="text-xs">
                    Amount ({draft?.currencyCode ?? "INR"})
                  </Label>
                  <Input
                    id="draft-amount"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0.01"
                    placeholder="500"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="draft-category" className="text-xs">
                    Category
                  </Label>
                  <Select
                    id="draft-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="draft-payer" className="text-xs">
                    Paid by
                  </Label>
                  <Select
                    id="draft-payer"
                    value={payerId}
                    onChange={(e) => setPayerId(e.target.value)}
                    required
                  >
                    <option value="">Select who paid…</option>
                    {members.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.displayName}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="draft-date" className="text-xs">
                    Date
                  </Label>
                  <Input
                    id="draft-date"
                    type="date"
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    required
                  />
                </div>
              </div>
              <p className="text-[11px] text-ink-muted">
                Split equally across outing members ({Math.max(members.length, 1)}). You can adjust
                splits later in Expenses.
              </p>
            </div>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Dismiss
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              {actionType === "expense_draft" ? "Add expense" : "Confirm & create"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
