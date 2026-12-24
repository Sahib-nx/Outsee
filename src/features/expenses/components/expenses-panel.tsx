"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, Receipt, Trash2, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useOutingWorkspace } from "@/features/outings/components/outing-workspace-context";
import {
  deleteExpenseAction,
  recordExpenseAction,
  recordSettlementAction,
  splitOutingExpenseTotalAction,
  voidSettlementAction,
} from "@/features/expenses/actions";
import { formatMinorCurrency } from "@/features/expenses/calculations";
import type { OutingExpensesData } from "@/features/expenses/queries";
import { EXPENSE_CATEGORIES } from "@/features/expenses/schemas";
import { useMoneyRealtime } from "@/features/expenses/use-money-realtime";
import { MoneyAiSummaryCard } from "@/features/expenses/components/money-ai-summary-card";
import {
  SPLIT_OUTDATED_MESSAGE,
  WhoPaysWhomList,
} from "@/features/expenses/components/who-pays-whom";
import type { PlanningMemberOption } from "@/features/planning/queries";
import { formatDate } from "@/lib/utils";
import type { ExpenseSplitMethod } from "@/types/database";

export function ExpensesPanel({
  outingId,
  groupId,
  data,
  members,
  currentUserId,
  isAdmin,
  isOwner = false,
}: {
  outingId: string;
  groupId?: string;
  data: OutingExpensesData;
  members: PlanningMemberOption[];
  currentUserId: string;
  isAdmin: boolean;
  isOwner?: boolean;
}) {
  const router = useRouter();
  const workspace = useOutingWorkspace();
  const refresh = React.useCallback(() => {
    if (workspace) {
      void workspace.refreshSection("expenses", { alsoInvalidate: ["overview"] });
    } else {
      router.refresh();
    }
  }, [workspace, router]);
  useMoneyRealtime({ outingId, groupId, onChange: refresh });
  const [state, action, isPending] = React.useActionState(recordExpenseAction, null);
  React.useEffect(() => {
    if (state?.ok) refresh();
  }, [state, refresh]);
  const [amountInput, setAmountInput] = React.useState("");
  const [splitMethod, setSplitMethod] = React.useState<ExpenseSplitMethod>("equal");
  const [multiPayer, setMultiPayer] = React.useState(false);
  const [singlePayerId, setSinglePayerId] = React.useState(currentUserId);
  const [payerAmounts, setPayerAmounts] = React.useState<Record<string, string>>({});
  const [shareState, setShareState] = React.useState<
    Record<string, { included: boolean; value: string }>
  >(() => Object.fromEntries(members.map((m) => [m.userId, { included: true, value: "" }])));
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [isSplitting, setIsSplitting] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const memberName = React.useCallback(
    (id: string) => members.find((m) => m.userId === id)?.displayName ?? "Member",
    [members],
  );

  const payersJson = React.useMemo(() => {
    if (!multiPayer) {
      return JSON.stringify([{ userId: singlePayerId, amount: amountInput || "0" }]);
    }
    return JSON.stringify(
      members.map((m) => ({
        userId: m.userId,
        amount: payerAmounts[m.userId] || "0",
      })),
    );
  }, [multiPayer, singlePayerId, amountInput, members, payerAmounts]);

  const sharesJson = React.useMemo(
    () =>
      JSON.stringify(
        members.map((m) => ({
          userId: m.userId,
          included: shareState[m.userId]?.included ?? true,
          value: shareState[m.userId]?.value ?? "",
        })),
      ),
    [members, shareState],
  );

  const handleSplit = async () => {
    if (isSplitting || !isOwner || data.summary.totalExpensesMinor <= 0) return;
    setActionError(null);
    setIsSplitting(true);
    try {
      const res = await splitOutingExpenseTotalAction(outingId);
      if (!res.ok) {
        setActionError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(res.message ?? "Total split equally.");
      refresh();
    } catch {
      const message = "Could not split the total. Please try again.";
      setActionError(message);
      toast.error(message);
    } finally {
      setIsSplitting(false);
    }
  };

  const handleSettle = async (fromUserId: string, toUserId: string, amountMinor: number) => {
    if (data.splitOutdated) {
      setActionError(SPLIT_OUTDATED_MESSAGE);
      toast.error(SPLIT_OUTDATED_MESSAGE);
      return;
    }
    const key = `${fromUserId}-${toUserId}-${amountMinor}`;
    if (busyKey === key) return;
    // Deterministic idempotency key prevents duplicate settlements on double-clicks/retries.
    const idempotencyKey = `${outingId.slice(0, 8)}-${fromUserId.slice(0, 8)}-${toUserId.slice(0, 8)}-${amountMinor}-${data.summary.totalSettledMinor}`;
    setActionError(null);
    setBusyKey(key);
    const res = await recordSettlementAction({
      outingId,
      fromUserId,
      toUserId,
      amountMinor,
      currencyCode: data.currencyCode,
      idempotencyKey,
    });
    setBusyKey(null);
    if (!res.ok) {
      setActionError(res.error);
      toast.error(res.error);
    } else {
      toast.success("Settlement recorded.");
      refresh();
    }
  };

  const handleVoid = async (settlementId: string) => {
    if (busyKey === settlementId) return;
    setActionError(null);
    setBusyKey(settlementId);
    const res = await voidSettlementAction(settlementId, outingId);
    setBusyKey(null);
    if (!res.ok) {
      setActionError(res.error);
      toast.error(res.error);
    } else {
      toast.success("Settlement voided.");
      refresh();
    }
  };

  const handleDeleteExpense = async (expenseId: string) => {
    if (busyKey === expenseId) return;
    setActionError(null);
    setBusyKey(expenseId);
    const res = await deleteExpenseAction(expenseId, outingId);
    setBusyKey(null);
    if (!res.ok) {
      setActionError(res.error);
      toast.error(res.error);
    } else {
      toast.success("Expense deleted.");
      refresh();
    }
  };

  return (
    <div className="space-y-5">
      {/* Totals summary cards */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-medium text-ink-muted">Total outing spend</p>
          <p className="mt-1 text-2xl font-bold text-ink">
            {formatMinorCurrency(data.summary.totalExpensesMinor, data.currencyCode)}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-ink-muted">Settled so far</p>
          <p className="mt-1 text-2xl font-bold text-accent">
            {formatMinorCurrency(data.summary.totalSettledMinor, data.currencyCode)}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-ink-muted">Open settlements</p>
          <p className="mt-1 text-2xl font-bold text-ink">
            {data.summary.suggestedSettlements.length}
          </p>
        </Card>
      </div>

      {actionError ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
        >
          {actionError}
        </div>
      ) : null}

      {data.splitOutdated ? (
        <div
          role="alert"
          className="rounded-lg border border-warm/30 bg-warm-soft px-3 py-2 text-xs text-warm"
        >
          {SPLIT_OUTDATED_MESSAGE}
        </div>
      ) : null}

      <MoneyAiSummaryCard
        outingId={outingId}
        groupId={groupId}
        isOwner={isOwner}
        enabled={Boolean(data.moneySummaryEnabled)}
        summary={data.moneySummary ?? null}
        hasExpenses={data.summary.totalExpensesMinor > 0}
        onUpdated={refresh}
      />

      {isOwner && (data.expenses.length > 0 || Boolean(data.split)) ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-ink">
              {data.split && !data.splitOutdated ? "Total split equally" : "Split the total"}
            </p>
            <p className="mt-0.5 text-xs text-ink-muted">
              {data.split && !data.splitOutdated
                ? `Split between ${data.split.memberCount} ${
                    data.split.memberCount === 1 ? "member" : "members"
                  }.`
                : "Split equally between every current member."}
            </p>
          </div>
          {!data.split || data.splitOutdated ? (
            <Button
              type="button"
              size="sm"
              disabled={isSplitting || data.summary.totalExpensesMinor <= 0}
              onClick={() => void handleSplit()}
            >
              {isSplitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : null}
              {data.split ? "Split again" : "Split total"}
            </Button>
          ) : null}
        </Card>
      ) : null}

      {/* Everyone sees who pays whom; the current member's own result is first and highlighted. */}
      {Boolean(data.split) || data.summary.suggestedSettlements.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Who pays whom</CardTitle>
            <CardDescription className="text-xs">
              Payments calculated from the split and adjusted for recorded settlements.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.summary.suggestedSettlements.length === 0 ? (
              <p className="rounded-lg border border-border bg-surface-muted/50 px-3 py-2.5 text-xs text-ink-muted">
                All settled up — no payments left.
              </p>
            ) : (
              <WhoPaysWhomList
                settlements={data.summary.suggestedSettlements}
                memberName={memberName}
                currentUserId={currentUserId}
                currencyCode={data.currencyCode}
                renderAction={(s) => {
                  const key = `${s.fromUserId}-${s.toUserId}-${s.amountMinor}`;
                  const canSettle =
                    isAdmin || currentUserId === s.fromUserId || currentUserId === s.toUserId;
                  if (!canSettle) return null;
                  return (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={data.splitOutdated || busyKey === key}
                      onClick={() => handleSettle(s.fromUserId, s.toUserId, s.amountMinor)}
                    >
                      {busyKey === key ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
                      )}
                      Mark settled
                    </Button>
                  );
                }}
              />
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Member balance breakdown */}
      {data.summary.perMember.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Balances by member</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {data.summary.perMember.map((m) => (
              <div
                key={m.userId}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
              >
                <div>
                  <p className="font-medium text-ink">{memberName(m.userId)}</p>
                  <p className="text-xs text-ink-muted">
                    Paid {formatMinorCurrency(m.paidMinor, data.currencyCode)} · Share{" "}
                    {formatMinorCurrency(m.shareMinor, data.currencyCode)}
                  </p>
                </div>
                <Badge
                  variant={
                    m.balanceMinor > 0 ? "accent" : m.balanceMinor < 0 ? "destructive" : "default"
                  }
                >
                  {m.balanceMinor > 0
                    ? `Gets ${formatMinorCurrency(m.balanceMinor, data.currencyCode)}`
                    : m.balanceMinor < 0
                      ? `Owes ${formatMinorCurrency(-m.balanceMinor, data.currencyCode)}`
                      : "Settled"}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* Record expense form */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Record an expense</CardTitle>
          <CardDescription className="text-xs">
            Supports multiple payers, equal/custom/percentage splits, exclusions, and private
            receipts.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={action} className="space-y-4">
            <input type="hidden" name="outingId" value={outingId} />
            <input type="hidden" name="payersJson" value={payersJson} />
            <input type="hidden" name="sharesJson" value={sharesJson} />
            <input type="hidden" name="currencyCode" value="INR" />

            {state && !state.ok ? (
              <p
                role="alert"
                className="rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive"
              >
                {state.error}
              </p>
            ) : null}
            {state?.ok ? (
              <p role="status" className="rounded-lg bg-accent-soft px-3 py-2 text-xs text-accent">
                {state.message}
              </p>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-[1fr_130px_130px]">
              <div className="space-y-1">
                <Label htmlFor="exp-desc" className="text-xs">
                  Description
                </Label>
                <Input id="exp-desc" name="description" placeholder="Homestay booking" required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="exp-amount" className="text-xs">
                  Amount (₹)
                </Label>
                <Input
                  id="exp-amount"
                  name="amount"
                  inputMode="decimal"
                  placeholder="3000.00"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="exp-date" className="text-xs">
                  Date
                </Label>
                <Input
                  id="exp-date"
                  name="expenseDate"
                  type="date"
                  defaultValue={new Date().toISOString().slice(0, 10)}
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="exp-cat" className="text-xs">
                  Category
                </Label>
                <Select id="exp-cat" name="category" defaultValue="other">
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="exp-split" className="text-xs">
                  Split method
                </Label>
                <Select
                  id="exp-split"
                  name="splitMethod"
                  value={splitMethod}
                  onChange={(e) => setSplitMethod(e.target.value as ExpenseSplitMethod)}
                >
                  <option value="equal">Equal split</option>
                  <option value="custom">Custom amounts</option>
                  <option value="percentage">Percentages (%)</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="exp-receipt" className="text-xs">
                  Receipt (optional)
                </Label>
                <Input
                  id="exp-receipt"
                  name="receiptFile"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="text-xs"
                />
              </div>
            </div>

            {/* Payers */}
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">Paid by</span>
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-muted">
                  <input
                    type="checkbox"
                    checked={multiPayer}
                    onChange={(e) => setMultiPayer(e.target.checked)}
                    className="h-3.5 w-3.5 accent-accent"
                  />
                  Multiple payers
                </label>
              </div>

              {!multiPayer ? (
                <Select
                  aria-label="Single payer"
                  value={singlePayerId}
                  onChange={(e) => setSinglePayerId(e.target.value)}
                >
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.displayName}
                    </option>
                  ))}
                </Select>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {members.map((m) => (
                    <div key={m.userId} className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-ink">{m.displayName}</span>
                      <Input
                        inputMode="decimal"
                        placeholder="0"
                        className="h-8 w-24 text-xs"
                        value={payerAmounts[m.userId] ?? ""}
                        onChange={(e) =>
                          setPayerAmounts((prev) => ({ ...prev, [m.userId]: e.target.value }))
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Participant split */}
            <div className="space-y-2 rounded-lg border border-border p-3">
              <span className="text-xs font-semibold text-ink">Split between</span>
              <div className="grid gap-2 sm:grid-cols-2">
                {members.map((m) => {
                  const row = shareState[m.userId] ?? { included: true, value: "" };
                  return (
                    <div key={m.userId} className="flex items-center justify-between gap-2">
                      <label className="flex min-w-0 cursor-pointer items-center gap-2 text-xs text-ink">
                        <input
                          type="checkbox"
                          checked={row.included}
                          onChange={(e) =>
                            setShareState((prev) => ({
                              ...prev,
                              [m.userId]: { ...row, included: e.target.checked },
                            }))
                          }
                          className="h-3.5 w-3.5 accent-accent"
                        />
                        <span className="truncate">{m.displayName}</span>
                      </label>
                      {splitMethod !== "equal" && row.included ? (
                        <Input
                          inputMode="decimal"
                          placeholder={splitMethod === "percentage" ? "%" : "₹"}
                          className="h-8 w-24 text-xs"
                          value={row.value}
                          onChange={(e) =>
                            setShareState((prev) => ({
                              ...prev,
                              [m.userId]: { ...row, value: e.target.value },
                            }))
                          }
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            <Button type="submit" size="sm" disabled={isPending}>
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Save expense
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Expense history */}
      {data.expenses.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Expenses ({data.expenses.length})</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {data.expenses.map((exp) => {
              const canDelete = isAdmin || exp.createdBy === currentUserId;
              return (
                <div key={exp.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-ink">{exp.description}</span>
                      <Badge variant="outline" className="capitalize">
                        {exp.category}
                      </Badge>
                      <Badge variant="default" className="capitalize">
                        {exp.splitMethod}
                      </Badge>
                    </div>
                    <p className="text-xs text-ink-muted">
                      {formatDate(exp.expenseDate)} · Paid by{" "}
                      {exp.payers
                        .map(
                          (p) =>
                            `${memberName(p.userId)} (${formatMinorCurrency(p.amountMinor, exp.currencyCode)})`,
                        )
                        .join(", ")}
                    </p>
                    {exp.receiptUrl ? (
                      <a
                        href={exp.receiptUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                      >
                        <Receipt className="h-3 w-3" aria-hidden="true" />
                        View receipt
                      </a>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-ink">
                      {formatMinorCurrency(exp.amountMinor, exp.currencyCode)}
                    </span>
                    {canDelete ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-ink-subtle hover:text-destructive"
                        aria-label={`Delete ${exp.description}`}
                        disabled={busyKey === exp.id}
                        onClick={() => handleDeleteExpense(exp.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      {/* Settlement history */}
      {data.settlements.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Settlement history</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {data.settlements.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
              >
                <span
                  className={s.status === "voided" ? "text-ink-muted line-through" : "text-ink"}
                >
                  {memberName(s.fromUserId)} paid {memberName(s.toUserId)}{" "}
                  <strong>{formatMinorCurrency(s.amountMinor, s.currencyCode)}</strong>{" "}
                  <span className="text-xs text-ink-muted">· {formatDate(s.settledAt)}</span>
                </span>
                <div className="flex items-center gap-2">
                  <Badge
                    variant={s.status === "settled" ? "accent" : "outline"}
                    className="capitalize"
                  >
                    {s.status}
                  </Badge>
                  {s.status === "settled" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-ink-muted hover:text-destructive"
                      disabled={busyKey === s.id}
                      onClick={() => handleVoid(s.id)}
                    >
                      <Undo2 className="h-3 w-3" />
                      Void
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
