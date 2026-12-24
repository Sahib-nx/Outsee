import {
  calculateOutingBalances,
  type OutingBalanceSummary,
} from "@/features/expenses/calculations";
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

export interface OutingExpensesData {
  expenses: ExpenseView[];
  settlements: SettlementView[];
  summary: OutingBalanceSummary;
  currencyCode: string;
}

export async function getOutingExpensesData(
  outingId: string,
  memberIds: string[],
): Promise<OutingExpensesData> {
  const result = await getOutingExpensesInternal(outingId, async () => memberIds);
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
  const result = await getOutingExpensesInternal(outingId, async () => {
    members = await getGroupMemberOptions(groupId);
    return members.map((m) => m.userId);
  });
  return { members, expensesData: result.expensesData };
}

async function getOutingExpensesInternal(
  outingId: string,
  loadMemberIds: () => Promise<string[]>,
): Promise<{ expensesData: OutingExpensesData }> {
  const emptySummary = calculateOutingBalances({ memberIds: [], expenses: [], settlements: [] });
  if (!isSupabaseConfigured() || !isValidUuid(outingId)) {
    return {
      expensesData: { expenses: [], settlements: [], summary: emptySummary, currencyCode: "INR" },
    };
  }

  const supabase = await createClient();
  const [memberIds, expRes, payersRes, sharesRes, settlementsRes] = await Promise.all([
    loadMemberIds(),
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
  ]);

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

  const summary = calculateOutingBalances({
    memberIds,
    expenses,
    settlements,
  });

  return {
    expensesData: {
      expenses,
      settlements,
      summary,
      currencyCode: expenses[0]?.currencyCode ?? "INR",
    },
  };
}
