"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Ellipsis,
  Loader2,
  Plus,
  Receipt,
  Trash2,
  Undo2,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { BottomSheet, BottomSheetContent } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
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
import { formatMinorCurrency, type SuggestedSettlement } from "@/features/expenses/calculations";
import type { OutingExpensesData } from "@/features/expenses/queries";
import { EXPENSE_CATEGORIES } from "@/features/expenses/schemas";
import { useMoneyRealtime } from "@/features/expenses/use-money-realtime";
import { MoneyAiSummaryCard } from "@/features/expenses/components/money-ai-summary-card";
import {
  SPLIT_OUTDATED_MESSAGE,
  settlementKey,
  WhoPaysWhomList,
} from "@/features/expenses/components/who-pays-whom";
import type { PlanningMemberOption } from "@/features/planning/queries";
import { cn, formatDate } from "@/lib/utils";
import type { ExpenseCategory, ExpenseSplitMethod } from "@/types/database";

export function MobileMoneyPanel({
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

  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [isSplitting, setIsSplitting] = React.useState(false);

  const [selectedExpenseId, setSelectedExpenseId] = React.useState<string | null>(null);
  const [expenseSheetError, setExpenseSheetError] = React.useState<string | null>(null);

  const [settleSheetOpen, setSettleSheetOpen] = React.useState(false);
  const [pendingSettlement, setPendingSettlement] = React.useState<SuggestedSettlement | null>(
    null,
  );
  const [canReturnToSettleList, setCanReturnToSettleList] = React.useState(false);
  const [settleError, setSettleError] = React.useState<string | null>(null);

  const [addSheetOpen, setAddSheetOpen] = React.useState(false);
  const [addFormKey, setAddFormKey] = React.useState(0);
  const [description, setDescription] = React.useState("");
  const [amountInput, setAmountInput] = React.useState("");
  const [expenseDate, setExpenseDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = React.useState<ExpenseCategory>("other");
  const [splitMethod, setSplitMethod] = React.useState<ExpenseSplitMethod>("equal");
  const [multiPayer, setMultiPayer] = React.useState(false);
  const [singlePayerId, setSinglePayerId] = React.useState(currentUserId);
  const [payerAmounts, setPayerAmounts] = React.useState<Record<string, string>>({});
  const [shareState, setShareState] = React.useState<
    Record<string, { included: boolean; value: string }>
  >(() => Object.fromEntries(members.map((m) => [m.userId, { included: true, value: "" }])));
  const [showMoreOptions, setShowMoreOptions] = React.useState(false);
  const [isSavingExpense, setIsSavingExpense] = React.useState(false);
  const [expenseFormError, setExpenseFormError] = React.useState<string | null>(null);

  const memberName = React.useCallback(
    (id: string) => members.find((m) => m.userId === id)?.displayName ?? "Member",
    [members],
  );

  const myBalanceMinor =
    data.summary.perMember.find((m) => m.userId === currentUserId)?.balanceMinor ?? 0;

  const mySuggestedSettlements = React.useMemo(
    () =>
      data.summary.suggestedSettlements.filter(
        (s) => s.fromUserId === currentUserId || s.toUserId === currentUserId,
      ),
    [data.summary.suggestedSettlements, currentUserId],
  );

  const selectedExpense = React.useMemo(
    () => data.expenses.find((expense) => expense.id === selectedExpenseId) ?? null,
    [data.expenses, selectedExpenseId],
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

  const openAddExpenseSheet = () => {
    setDescription("");
    setAmountInput("");
    setExpenseDate(new Date().toISOString().slice(0, 10));
    setCategory("other");
    setSplitMethod("equal");
    setMultiPayer(false);
    setSinglePayerId(currentUserId);
    setPayerAmounts({});
    setShareState(
      Object.fromEntries(members.map((m) => [m.userId, { included: true, value: "" }])),
    );
    setShowMoreOptions(false);
    setExpenseFormError(null);
    setAddFormKey((key) => key + 1);
    setAddSheetOpen(true);
  };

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

  const openSettlement = (settlement: SuggestedSettlement) => {
    if (data.splitOutdated) return;
    setSettleError(null);
    setCanReturnToSettleList(false);
    setPendingSettlement(settlement);
    setSettleSheetOpen(true);
  };

  const handleTopSettle = () => {
    if (data.splitOutdated || mySuggestedSettlements.length === 0) return;
    if (mySuggestedSettlements.length === 1) {
      openSettlement(mySuggestedSettlements[0]!);
      return;
    }
    setSettleError(null);
    setCanReturnToSettleList(false);
    setPendingSettlement(null);
    setSettleSheetOpen(true);
  };

  const handleSettleSheetOpenChange = (open: boolean) => {
    setSettleSheetOpen(open);
    if (!open) {
      setPendingSettlement(null);
      setCanReturnToSettleList(false);
      setSettleError(null);
    }
  };

  const handleSettle = async (settlement: SuggestedSettlement) => {
    if (data.splitOutdated) {
      setActionError(SPLIT_OUTDATED_MESSAGE);
      setSettleError(SPLIT_OUTDATED_MESSAGE);
      return;
    }
    const key = settlementKey(settlement);
    if (busyKey === key) return;
    // Deterministic idempotency key prevents duplicate settlements on double-clicks/retries.
    const idempotencyKey = `${outingId.slice(0, 8)}-${settlement.fromUserId.slice(0, 8)}-${settlement.toUserId.slice(0, 8)}-${settlement.amountMinor}-${data.summary.totalSettledMinor}`;
    setActionError(null);
    setSettleError(null);
    setBusyKey(key);
    try {
      const res = await recordSettlementAction({
        outingId,
        fromUserId: settlement.fromUserId,
        toUserId: settlement.toUserId,
        amountMinor: settlement.amountMinor,
        currencyCode: data.currencyCode,
        idempotencyKey,
      });
      if (!res.ok) {
        setActionError(res.error);
        setSettleError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(res.message ?? "Settlement recorded.");
      setSettleSheetOpen(false);
      setPendingSettlement(null);
      refresh();
    } catch {
      const message = "Could not record settlement. Please try again.";
      setActionError(message);
      setSettleError(message);
      toast.error(message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleVoid = async (settlementId: string) => {
    if (busyKey === settlementId) return;
    setActionError(null);
    setBusyKey(settlementId);
    try {
      const res = await voidSettlementAction(settlementId, outingId);
      if (!res.ok) {
        setActionError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(res.message ?? "Settlement voided.");
      refresh();
    } catch {
      const message = "Could not void settlement. Please try again.";
      setActionError(message);
      toast.error(message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteExpense = async (expenseId: string) => {
    if (busyKey === expenseId) return;
    setActionError(null);
    setExpenseSheetError(null);
    setBusyKey(expenseId);
    try {
      const res = await deleteExpenseAction(expenseId, outingId);
      if (!res.ok) {
        setActionError(res.error);
        setExpenseSheetError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(res.message ?? "Expense deleted.");
      setSelectedExpenseId(null);
      refresh();
    } catch {
      const message = "Could not delete expense. Please try again.";
      setActionError(message);
      setExpenseSheetError(message);
      toast.error(message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSavingExpense) return;
    const formData = new FormData(event.currentTarget);
    setExpenseFormError(null);
    setIsSavingExpense(true);
    try {
      const res = await recordExpenseAction(null, formData);
      if (!res.ok) {
        setExpenseFormError(res.error);
        return;
      }
      toast.success(res.message ?? "Expense recorded.");
      setAddSheetOpen(false);
      refresh();
    } catch {
      setExpenseFormError("Could not record expense. Please try again.");
    } finally {
      setIsSavingExpense(false);
    }
  };

  const balanceSummary =
    myBalanceMinor < 0 ? (
      <>
        You owe{" "}
        <span className="font-bold text-destructive">
          {formatMinorCurrency(-myBalanceMinor, data.currencyCode)}
        </span>
      </>
    ) : myBalanceMinor > 0 ? (
      <>
        You get{" "}
        <span className="font-bold text-accent">
          {formatMinorCurrency(myBalanceMinor, data.currencyCode)}
        </span>
      </>
    ) : (
      "All settled up"
    );

  const showOwnerSplit = isOwner && (data.expenses.length > 0 || Boolean(data.split));
  const showWhoPaysWhom = Boolean(data.split) || data.summary.suggestedSettlements.length > 0;

  return (
    <div className="space-y-4 pb-20 md:pb-0">
      <section
        aria-label="Your balance"
        className="flex min-h-[64px] items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-ink shadow-card"
      >
        <p className="min-w-0 text-base font-semibold leading-snug">{balanceSummary}</p>
        {mySuggestedSettlements.length > 0 ? (
          <Button
            type="button"
            size="sm"
            className="min-h-11 shrink-0 px-4"
            disabled={data.splitOutdated}
            onClick={handleTopSettle}
          >
            Settle
          </Button>
        ) : null}
      </section>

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

      {showOwnerSplit ? (
        <section
          aria-label="Split total"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-card"
        >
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
              className="min-h-11 shrink-0 px-4"
              disabled={isSplitting || data.summary.totalExpensesMinor <= 0}
              onClick={() => void handleSplit()}
            >
              {isSplitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {data.split ? "Split again" : "Split total"}
            </Button>
          ) : null}
        </section>
      ) : null}

      {showWhoPaysWhom ? (
        <section aria-labelledby="mobile-who-pays-heading" className="space-y-2.5">
          <h2 id="mobile-who-pays-heading" className="text-sm font-semibold text-ink">
            Who pays whom
          </h2>
          {data.summary.suggestedSettlements.length === 0 ? (
            <p className="rounded-xl border border-border bg-surface px-4 py-3 text-xs text-ink-muted shadow-card">
              All settled up — no payments left.
            </p>
          ) : (
            <WhoPaysWhomList
              settlements={data.summary.suggestedSettlements}
              memberName={memberName}
              currentUserId={currentUserId}
              currencyCode={data.currencyCode}
              renderAction={(settlement) => {
                const canSettle =
                  isAdmin ||
                  currentUserId === settlement.fromUserId ||
                  currentUserId === settlement.toUserId;
                if (!canSettle) return null;
                const key = settlementKey(settlement);
                return (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-11 w-full"
                    disabled={data.splitOutdated || busyKey === key}
                    onClick={() => openSettlement(settlement)}
                  >
                    {busyKey === key ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    )}
                    Mark settled
                  </Button>
                );
              }}
            />
          )}
        </section>
      ) : null}

      <section aria-labelledby="mobile-expenses-heading" className="space-y-2.5">
        <h2 id="mobile-expenses-heading" className="text-sm font-semibold text-ink">
          Expenses
          {data.expenses.length > 0 ? (
            <span className="font-normal text-ink-muted"> ({data.expenses.length})</span>
          ) : null}
        </h2>

        {data.expenses.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="No expenses yet"
            description="Add the first expense to start splitting costs."
            action={
              <Button type="button" className="min-h-11" onClick={openAddExpenseSheet}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add expense
              </Button>
            }
          />
        ) : (
          <ul className="space-y-2">
            {data.expenses.map((expense) => (
              <li
                key={expense.id}
                className="flex items-start gap-2 rounded-xl border border-border bg-surface p-3 shadow-card"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 break-words text-sm font-semibold text-ink">
                      {expense.description}
                    </p>
                    <p className="shrink-0 text-sm font-bold text-ink">
                      {formatMinorCurrency(expense.amountMinor, expense.currencyCode)}
                    </p>
                  </div>
                  <p className="mt-1 break-words text-xs text-ink-muted">
                    {formatDate(expense.expenseDate)} · Paid by{" "}
                    {expense.payers
                      .map(
                        (payer) =>
                          `${memberName(payer.userId)} (${formatMinorCurrency(payer.amountMinor, expense.currencyCode)})`,
                      )
                      .join(", ") || "—"}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Expense options for ${expense.description}`}
                  onClick={() => {
                    setExpenseSheetError(null);
                    setSelectedExpenseId(expense.id);
                  }}
                  className="-mr-1 -mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
                >
                  <Ellipsis className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div>
        <button
          type="button"
          aria-expanded={detailsOpen}
          aria-controls="mobile-money-details"
          onClick={() => setDetailsOpen((open) => !open)}
          className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-border bg-surface px-4 py-2.5 text-left text-sm font-semibold text-ink shadow-card transition-colors hover:bg-surface-muted"
        >
          <span>Details</span>
          <ChevronDown
            className={cn(
              "h-4 w-4 shrink-0 text-ink-muted transition-transform duration-150",
              detailsOpen && "rotate-180",
            )}
            aria-hidden="true"
          />
        </button>

        {detailsOpen ? (
          <div id="mobile-money-details" className="mt-3 space-y-4">
            <div className="grid grid-cols-3 gap-2">
              <div className="min-w-0 rounded-xl border border-border bg-surface p-3 shadow-card">
                <p className="text-[10px] font-medium text-ink-muted">Total spend</p>
                <p className="mt-1 break-words text-sm font-bold text-ink">
                  {formatMinorCurrency(data.summary.totalExpensesMinor, data.currencyCode)}
                </p>
              </div>
              <div className="min-w-0 rounded-xl border border-border bg-surface p-3 shadow-card">
                <p className="text-[10px] font-medium text-ink-muted">Settled</p>
                <p className="mt-1 break-words text-sm font-bold text-accent">
                  {formatMinorCurrency(data.summary.totalSettledMinor, data.currencyCode)}
                </p>
              </div>
              <div className="min-w-0 rounded-xl border border-border bg-surface p-3 shadow-card">
                <p className="text-[10px] font-medium text-ink-muted">Open</p>
                <p className="mt-1 text-sm font-bold text-ink">
                  {data.summary.suggestedSettlements.length}
                </p>
              </div>
            </div>

            {data.summary.perMember.length > 0 ? (
              <div className="rounded-xl border border-border bg-surface p-3 shadow-card">
                <h3 className="text-sm font-semibold text-ink">Balances by member</h3>
                <div className="mt-1 divide-y divide-border">
                  {data.summary.perMember.map((member) => (
                    <div
                      key={member.userId}
                      className="flex items-center justify-between gap-2 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{memberName(member.userId)}</p>
                        <p className="text-[11px] text-ink-muted">
                          Paid {formatMinorCurrency(member.paidMinor, data.currencyCode)} · Share{" "}
                          {formatMinorCurrency(member.shareMinor, data.currencyCode)}
                        </p>
                      </div>
                      <Badge
                        variant={
                          member.balanceMinor > 0
                            ? "accent"
                            : member.balanceMinor < 0
                              ? "destructive"
                              : "default"
                        }
                      >
                        {member.balanceMinor > 0
                          ? `Gets ${formatMinorCurrency(member.balanceMinor, data.currencyCode)}`
                          : member.balanceMinor < 0
                            ? `Owes ${formatMinorCurrency(-member.balanceMinor, data.currencyCode)}`
                            : "Settled"}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {data.settlements.length > 0 ? (
              <div className="rounded-xl border border-border bg-surface p-3 shadow-card">
                <h3 className="text-sm font-semibold text-ink">Settlement history</h3>
                <div className="mt-1 divide-y divide-border">
                  {data.settlements.map((settlement) => (
                    <div key={settlement.id} className="space-y-1 py-2.5 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={cn(
                            "min-w-0 break-words text-xs",
                            settlement.status === "voided"
                              ? "text-ink-muted line-through"
                              : "text-ink",
                          )}
                        >
                          {memberName(settlement.fromUserId)} paid {memberName(settlement.toUserId)}{" "}
                          <strong>
                            {formatMinorCurrency(settlement.amountMinor, settlement.currencyCode)}
                          </strong>
                        </span>
                        <Badge
                          variant={settlement.status === "settled" ? "accent" : "outline"}
                          className="shrink-0 capitalize"
                        >
                          {settlement.status}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-ink-muted">
                          {formatDate(settlement.settledAt)}
                        </span>
                        {settlement.status === "settled" ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="min-h-11 px-3 text-xs text-ink-muted hover:text-destructive"
                            disabled={busyKey === settlement.id}
                            onClick={() => void handleVoid(settlement.id)}
                          >
                            {busyKey === settlement.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            Void
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {data.expenses.length > 0 ? (
        <button
          type="button"
          onClick={openAddExpenseSheet}
          className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-4 z-30 inline-flex min-h-14 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink shadow-elevated transition-transform active:scale-[0.98] md:hidden"
        >
          <Plus className="h-5 w-5" aria-hidden="true" />
          Add expense
        </button>
      ) : null}

      <BottomSheet
        open={addSheetOpen}
        onOpenChange={(open) => {
          setAddSheetOpen(open);
          if (!open) setExpenseFormError(null);
        }}
      >
        <BottomSheetContent title="Add expense" description="Paid by you today, split equally.">
          <form key={addFormKey} onSubmit={handleAddSubmit} className="space-y-4">
            <input type="hidden" name="outingId" value={outingId} />
            <input type="hidden" name="payersJson" value={payersJson} />
            <input type="hidden" name="sharesJson" value={sharesJson} />
            <input type="hidden" name="currencyCode" value="INR" />

            {expenseFormError ? (
              <p
                role="alert"
                className="rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive"
              >
                {expenseFormError}
              </p>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="mobile-exp-amount" className="text-xs text-ink-muted">
                Amount (₹)
              </Label>
              <Input
                id="mobile-exp-amount"
                name="amount"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                value={amountInput}
                onChange={(event) => setAmountInput(event.target.value)}
                className="h-12 text-lg font-semibold"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mobile-exp-desc" className="text-xs text-ink-muted">
                What for?
              </Label>
              <Input
                id="mobile-exp-desc"
                name="description"
                placeholder="Homestay booking"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={160}
                className="h-11"
                required
              />
            </div>

            <button
              type="button"
              aria-expanded={showMoreOptions}
              aria-controls="mobile-expense-more-options"
              onClick={() => setShowMoreOptions((open) => !open)}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-1 text-left text-sm font-medium text-accent"
            >
              <span>More options</span>
              <ChevronDown
                className={cn(
                  "h-4 w-4 shrink-0 transition-transform duration-150",
                  showMoreOptions && "rotate-180",
                )}
                aria-hidden="true"
              />
            </button>

            <div id="mobile-expense-more-options" hidden={!showMoreOptions} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="mobile-exp-date" className="text-xs text-ink-muted">
                    Date
                  </Label>
                  <Input
                    id="mobile-exp-date"
                    name="expenseDate"
                    type="date"
                    value={expenseDate}
                    onChange={(event) => setExpenseDate(event.target.value)}
                    className="h-11"
                    required
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="mobile-exp-cat" className="text-xs text-ink-muted">
                    Category
                  </Label>
                  <Select
                    id="mobile-exp-cat"
                    name="category"
                    value={category}
                    onChange={(event) => setCategory(event.target.value as ExpenseCategory)}
                    className="h-11"
                  >
                    {EXPENSE_CATEGORIES.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="mobile-exp-split" className="text-xs text-ink-muted">
                  Split type
                </Label>
                <Select
                  id="mobile-exp-split"
                  name="splitMethod"
                  value={splitMethod}
                  onChange={(event) => setSplitMethod(event.target.value as ExpenseSplitMethod)}
                  className="h-11"
                >
                  <option value="equal">Equal split</option>
                  <option value="custom">Custom amounts</option>
                  <option value="percentage">Percentages (%)</option>
                </Select>
              </div>

              <div className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">Paid by</span>
                  <label className="flex min-h-11 cursor-pointer items-center gap-1.5 text-xs text-ink-muted">
                    <input
                      type="checkbox"
                      checked={multiPayer}
                      onChange={(event) => setMultiPayer(event.target.checked)}
                      className="h-4 w-4 accent-accent"
                    />
                    Multiple payers
                  </label>
                </div>

                {!multiPayer ? (
                  <Select
                    aria-label="Single payer"
                    value={singlePayerId}
                    onChange={(event) => setSinglePayerId(event.target.value)}
                    className="h-11"
                  >
                    {members.map((member) => (
                      <option key={member.userId} value={member.userId}>
                        {member.displayName}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <div className="grid gap-2">
                    {members.map((member) => (
                      <div
                        key={member.userId}
                        className="flex min-h-11 items-center justify-between gap-2"
                      >
                        <span className="min-w-0 flex-1 truncate text-xs text-ink">
                          {member.displayName}
                        </span>
                        <Input
                          aria-label={`${member.displayName} paid amount`}
                          inputMode="decimal"
                          placeholder="0"
                          className="h-11 w-24 text-xs"
                          value={payerAmounts[member.userId] ?? ""}
                          onChange={(event) =>
                            setPayerAmounts((prev) => ({
                              ...prev,
                              [member.userId]: event.target.value,
                            }))
                          }
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-lg border border-border p-3">
                <span className="text-xs font-semibold text-ink">Split between</span>
                <div className="grid gap-1">
                  {members.map((member) => {
                    const row = shareState[member.userId] ?? { included: true, value: "" };
                    return (
                      <div
                        key={member.userId}
                        className="flex min-h-11 items-center justify-between gap-2"
                      >
                        <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs text-ink">
                          <input
                            type="checkbox"
                            checked={row.included}
                            onChange={(event) =>
                              setShareState((prev) => ({
                                ...prev,
                                [member.userId]: {
                                  ...row,
                                  included: event.target.checked,
                                },
                              }))
                            }
                            className="h-4 w-4 accent-accent"
                          />
                          <span className="truncate">{member.displayName}</span>
                        </label>
                        {splitMethod !== "equal" && row.included ? (
                          <Input
                            aria-label={`${member.displayName} share`}
                            inputMode="decimal"
                            placeholder={splitMethod === "percentage" ? "%" : "₹"}
                            className="h-11 w-24 text-xs"
                            value={row.value}
                            onChange={(event) =>
                              setShareState((prev) => ({
                                ...prev,
                                [member.userId]: { ...row, value: event.target.value },
                              }))
                            }
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="mobile-exp-receipt" className="text-xs text-ink-muted">
                  Receipt (optional)
                </Label>
                <Input
                  id="mobile-exp-receipt"
                  name="receiptFile"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="h-auto min-h-11 py-2 text-xs"
                />
              </div>
            </div>

            <Button type="submit" className="min-h-12 w-full" disabled={isSavingExpense}>
              {isSavingExpense ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              Save
            </Button>
          </form>
        </BottomSheetContent>
      </BottomSheet>

      <BottomSheet
        open={Boolean(selectedExpense)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedExpenseId(null);
            setExpenseSheetError(null);
          }
        }}
      >
        {selectedExpense ? (
          <BottomSheetContent title="Expense details">
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words text-base font-semibold text-ink">
                    {selectedExpense.description}
                  </p>
                  <p className="mt-1 text-xs text-ink-muted">
                    {formatDate(selectedExpense.expenseDate)}
                  </p>
                </div>
                <p className="shrink-0 text-lg font-bold text-ink">
                  {formatMinorCurrency(selectedExpense.amountMinor, selectedExpense.currencyCode)}
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <Badge variant="outline" className="capitalize">
                  {selectedExpense.category}
                </Badge>
                <Badge variant="default" className="capitalize">
                  {selectedExpense.splitMethod}
                </Badge>
              </div>

              <div className="rounded-xl bg-surface-muted p-3 text-xs text-ink-muted">
                Paid by{" "}
                {selectedExpense.payers
                  .map(
                    (payer) =>
                      `${memberName(payer.userId)} (${formatMinorCurrency(payer.amountMinor, selectedExpense.currencyCode)})`,
                  )
                  .join(", ") || "—"}
              </div>

              {expenseSheetError ? (
                <p
                  role="alert"
                  className="rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive"
                >
                  {expenseSheetError}
                </p>
              ) : null}

              {selectedExpense.receiptUrl ? (
                <Button asChild variant="outline" className="min-h-11 w-full justify-start">
                  <a href={selectedExpense.receiptUrl} target="_blank" rel="noopener noreferrer">
                    <Receipt className="h-4 w-4" aria-hidden="true" />
                    View receipt
                  </a>
                </Button>
              ) : null}

              {isAdmin || selectedExpense.createdBy === currentUserId ? (
                <Button
                  type="button"
                  variant="destructive"
                  className="min-h-11 w-full"
                  disabled={busyKey === selectedExpense.id}
                  onClick={() => void handleDeleteExpense(selectedExpense.id)}
                >
                  {busyKey === selectedExpense.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  Delete expense
                </Button>
              ) : null}
            </div>
          </BottomSheetContent>
        ) : null}
      </BottomSheet>

      <BottomSheet open={settleSheetOpen} onOpenChange={handleSettleSheetOpenChange}>
        <BottomSheetContent
          title={pendingSettlement ? "Confirm settlement" : "Settle up"}
          description={pendingSettlement ? undefined : "Choose a payment to record."}
        >
          {settleError ? (
            <p
              role="alert"
              className="mb-3 rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive"
            >
              {settleError}
            </p>
          ) : null}

          {pendingSettlement ? (
            <div className="space-y-4">
              {data.splitOutdated ? (
                <p role="alert" className="rounded-lg bg-warm-soft px-3 py-2 text-xs text-warm">
                  {SPLIT_OUTDATED_MESSAGE}
                </p>
              ) : null}
              <div className="rounded-xl bg-surface-muted p-4 text-center">
                <p className="text-sm text-ink">
                  <span className="font-semibold">{memberName(pendingSettlement.fromUserId)}</span>{" "}
                  pays{" "}
                  <span className="font-semibold">{memberName(pendingSettlement.toUserId)}</span>
                </p>
                <p className="mt-1 text-2xl font-bold text-ink">
                  {formatMinorCurrency(pendingSettlement.amountMinor, data.currencyCode)}
                </p>
              </div>
              <div className="flex gap-2">
                {canReturnToSettleList ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-12 flex-1"
                    onClick={() => {
                      setCanReturnToSettleList(false);
                      setPendingSettlement(null);
                      setSettleError(null);
                    }}
                  >
                    Back
                  </Button>
                ) : null}
                <Button
                  type="button"
                  className="min-h-12 flex-1"
                  disabled={data.splitOutdated || busyKey === settlementKey(pendingSettlement)}
                  onClick={() => void handleSettle(pendingSettlement)}
                >
                  {busyKey === settlementKey(pendingSettlement) ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  Record settlement
                </Button>
              </div>
            </div>
          ) : (
            <ul className="space-y-2">
              {mySuggestedSettlements.map((settlement) => (
                <li key={settlementKey(settlement)}>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingSettlement(settlement);
                      setCanReturnToSettleList(true);
                    }}
                    className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border border-border bg-surface px-3 py-2.5 text-left transition-colors hover:bg-surface-muted"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-ink">
                        {memberName(settlement.fromUserId)} → {memberName(settlement.toUserId)}
                      </span>
                      <span className="mt-0.5 block text-xs text-ink-muted">
                        {formatMinorCurrency(settlement.amountMinor, data.currencyCode)}
                      </span>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </BottomSheetContent>
      </BottomSheet>
    </div>
  );
}
