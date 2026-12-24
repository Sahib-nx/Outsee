import {
  calculateOutingBalances,
  isSavedSplitOutdated,
  type OutingBalanceSummary,
  type SavedExpenseSplit,
  type SplitShareEntry,
} from "@/features/expenses/calculations";
import {
  buildCanonicalMoneySummaryInput,
  computeMoneyInputHash,
  type OutingMoneySummaryView,
} from "@/features/expenses/money-summary";
import { getGroupMemberOptions, type PlanningMemberOption } from "@/features/planning/queries";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { ExpenseCategory, ExpenseSplitMethod, SettlementStatus } from "@/types/database";

export interface ExpenseView {
  id: string;
  description: string;
  amountMinor: number;
  currencyCode: string;
  category: ExpenseCategory;
  splitMethod: ExpenseSplitMethod;
  expenseDate: string;
  receiptUrl: string | null;
  notes: string | null;
  createdBy: string | null;
  payers: { userId: string; amountMinor: number }[];
  shares: {
    userId: string;
    shareAmountMinor: number;
    percentage: number | null;
    isIncluded: boolean;
  }[];
}

export interface SettlementView {
  id: string;
  fromUserId: string;
  toUserId: string;
  amountMinor: number;
  currencyCode: string;
  status: SettlementStatus;
  notes: string | null;
  settledAt: string;
}

export interface OutingExpenseSplitView extends SavedExpenseSplit {
  currencyCode: string;
}

export interface OutingExpensesData {
  expenses: ExpenseView[];
  settlements: SettlementView[];
  summary: OutingBalanceSummary;
  currencyCode: string;
  split: OutingExpenseSplitView | null;
  splitOutdated: boolean;
  moneySummary?: OutingMoneySummaryView | null;
  moneySummaryEnabled?: boolean;
}

function parseSplitShares(raw: unknown): SplitShareEntry[] {
  if (!Array.isArray(raw)) return [];
  const shares: SplitShareEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const userId = record.user_id ?? record.userId;
    const shareAmountMinor = record.share_amount_minor ?? record.shareMinor;
    if (
      typeof userId === "string" &&
      typeof shareAmountMinor === "number" &&
      Number.isSafeInteger(shareAmountMinor) &&
      shareAmountMinor >= 0
    ) {
      shares.push({ userId, shareAmountMinor });
    }
  }
  return shares;
}

export async function getOutingExpensesData(
  outingId: string,
  memberIds: string[],
): Promise<OutingExpensesData> {
  const result = await getOutingExpensesInternal(outingId, null, async () =>
    memberIds.map((userId) => ({ userId, displayName: "Member", avatarUrl: null })),
  );
  return result.expensesData;
}

/**
 * Fetches group member options and all 4 expense/settlement tables in a single parallel batch,
 * eliminating the sequential member-lookup waterfall.
 */
export async function getOutingExpensesWithMembers(
  outingId: string,
  groupId: string,
): Promise<{ members: PlanningMemberOption[]; expensesData: OutingExpensesData }> {
  let members: PlanningMemberOption[] = [];
  const result = await getOutingExpensesInternal(outingId, groupId, async () => {
    members = await getGroupMemberOptions(groupId);
    return members;
  });
  return { members, expensesData: result.expensesData };
}

async function getOutingExpensesInternal(
  outingId: string,
  groupId: string | null,
  loadMembers: () => Promise<PlanningMemberOption[]>,
): Promise<{ expensesData: OutingExpensesData }> {
  const emptySummary = calculateOutingBalances({ memberIds: [], expenses: [], settlements: [] });
  if (!isSupabaseConfigured() || !isValidUuid(outingId)) {
    return {
      expensesData: {
        expenses: [],
        settlements: [],
        summary: emptySummary,
        currencyCode: "INR",
        split: null,
        splitOutdated: false,
        moneySummary: null,
        moneySummaryEnabled: false,
      },
    };
  }

  const supabase = await createClient();
  const [
    loadedMembers,
    expRes,
    payersRes,
    sharesRes,
    settlementsRes,
    splitRes,
    summaryRes,
    settingRes,
  ] = await Promise.all([
    loadMembers(),
    supabase
      .from("outing_expenses")
      .select(
        "id, description, amount_minor, currency_code, category, split_method, expense_date, receipt_path, notes, created_by",
      )
      .eq("outing_id", outingId)
      .order("expense_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("outing_expense_payers")
      .select("expense_id, user_id, amount_minor")
      .eq("outing_id", outingId),
    supabase
      .from("outing_expense_shares")
      .select("expense_id, user_id, share_amount_minor, percentage, is_included")
      .eq("outing_id", outingId),
    supabase
      .from("outing_settlements")
      .select(
        "id, from_user_id, to_user_id, amount_minor, currency_code, status, notes, settled_at",
      )
      .eq("outing_id", outingId)
      .order("settled_at", { ascending: false })
      .limit(100),
    supabase
      .from("outing_expense_splits")
      .select("outing_id, total_minor, currency_code, member_count, shares, split_by, split_at")
      .eq("outing_id", outingId)
      .maybeSingle(),
    supabase
      .from("outing_money_summaries")
      .select(
        "outing_id, input_hash, summary, status, provider, model, generated_at, error_code, claimed_at",
      )
      .eq("outing_id", outingId)
      .maybeSingle(),
    groupId
      ? supabase
          .from("group_ai_settings")
          .select("money_ai_summary_enabled")
          .eq("group_id", groupId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  const memberIds = loadedMembers.map((m) => m.userId);

  const payersByExp = new Map<string, { userId: string; amountMinor: number }[]>();
  for (const p of payersRes.data ?? []) {
    const list = payersByExp.get(p.expense_id) ?? [];
    list.push({ userId: p.user_id, amountMinor: Number(p.amount_minor) });
    payersByExp.set(p.expense_id, list);
  }

  const sharesByExp = new Map<string, ExpenseView["shares"]>();
  for (const s of sharesRes.data ?? []) {
    const list = sharesByExp.get(s.expense_id) ?? [];
    list.push({
      userId: s.user_id,
      shareAmountMinor: Number(s.share_amount_minor),
      percentage: s.percentage !== null ? Number(s.percentage) : null,
      isIncluded: s.is_included,
    });
    sharesByExp.set(s.expense_id, list);
  }

  // Generate short-lived signed URLs for private receipt files in parallel
  const rawExpenses = expRes.data ?? [];
  const receiptPaths = rawExpenses
    .map((e) => e.receipt_path)
    .filter((p): p is string => Boolean(p));
  const signedMap = new Map<string, string>();
  if (receiptPaths.length > 0) {
    const { data: signed } = await supabase.storage
      .from("receipts")
      .createSignedUrls(receiptPaths, 900);
    for (const item of signed ?? []) {
      if (item.path && item.signedUrl) {
        signedMap.set(item.path, item.signedUrl);
      }
    }
  }

  const expenses: ExpenseView[] = rawExpenses.map((e) => ({
    id: e.id,
    description: e.description,
    amountMinor: Number(e.amount_minor),
    currencyCode: e.currency_code,
    category: e.category,
    splitMethod: e.split_method,
    expenseDate: e.expense_date,
    receiptUrl: e.receipt_path ? (signedMap.get(e.receipt_path) ?? null) : null,
    notes: e.notes,
    createdBy: e.created_by,
    payers: payersByExp.get(e.id) ?? [],
    shares: sharesByExp.get(e.id) ?? [],
  }));

  const settlements: SettlementView[] = (settlementsRes.data ?? []).map((s) => ({
    id: s.id,
    fromUserId: s.from_user_id,
    toUserId: s.to_user_id,
    amountMinor: Number(s.amount_minor),
    currencyCode: s.currency_code,
    status: s.status,
    notes: s.notes,
    settledAt: s.settled_at,
  }));

  const rawSplit = splitRes.data;
  const splitShares = rawSplit ? parseSplitShares(rawSplit.shares) : [];
  const split: OutingExpenseSplitView | null =
    rawSplit && splitShares.length > 0
      ? {
          totalMinor: Number(rawSplit.total_minor),
          currencyCode: rawSplit.currency_code,
          memberCount: rawSplit.member_count,
          shares: splitShares,
          splitBy: rawSplit.split_by,
          splitAt: rawSplit.split_at,
        }
      : null;

  const summary = calculateOutingBalances({
    memberIds,
    expenses,
    settlements,
    splitShares: split?.shares ?? null,
  });

  const currencyCode = expenses[0]?.currencyCode ?? "INR";
  const splitOutdated = isSavedSplitOutdated(split, summary.totalExpensesMinor, memberIds);

  let moneySummary: OutingMoneySummaryView | null = null;
  if (!summaryRes.error && summaryRes.data) {
    const canonical = buildCanonicalMoneySummaryInput({
      currencyCode,
      expenses: expenses.map((e) => ({ amountMinor: e.amountMinor, category: e.category })),
      members: loadedMembers.map((m) => ({ userId: m.userId, displayName: m.displayName })),
      summary,
      split,
      splitOutdated,
    });
    const currentHash = await computeMoneyInputHash(canonical);
    const matchesCurrent =
      summaryRes.data.status === "ready" &&
      Boolean(summaryRes.data.summary?.trim()) &&
      summaryRes.data.input_hash === currentHash;

    moneySummary = {
      outingId: summaryRes.data.outing_id,
      inputHash: summaryRes.data.input_hash,
      summary: matchesCurrent ? summaryRes.data.summary : null,
      status: summaryRes.data.status,
      provider: summaryRes.data.provider,
      model: summaryRes.data.model,
      generatedAt: summaryRes.data.generated_at,
      errorCode: summaryRes.data.error_code,
      claimedAt: summaryRes.data.claimed_at,
      matchesCurrent,
    };
  }

  return {
    expensesData: {
      expenses,
      settlements,
      summary,
      currencyCode,
      split,
      splitOutdated,
      moneySummary,
      moneySummaryEnabled: Boolean(!settingRes.error && settingRes.data?.money_ai_summary_enabled),
    },
  };
}
