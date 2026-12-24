/**
 * Deterministic financial calculation engine for Outsee expenses.
 * All amounts use exact integer minor units (e.g., paise/cents: ₹100.50 -> 10050).
 * Never uses floating-point addition/subtraction for final balances.
 */

export interface ExpensePayerEntry {
  userId: string;
  amountMinor: number;
}

export interface ExpenseShareEntry {
  userId: string;
  shareAmountMinor: number;
  percentage?: number | null;
  isIncluded: boolean;
}

export interface SplitShareEntry {
  userId: string;
  shareAmountMinor: number;
}

export interface SavedExpenseSplit {
  totalMinor: number;
  memberCount: number;
  shares: SplitShareEntry[];
  splitAt: string;
  splitBy: string | null;
}

export interface ExpenseRecordForCalc {
  id: string;
  amountMinor: number;
  payers: ExpensePayerEntry[];
  shares: ExpenseShareEntry[];
}

export interface SettlementRecordForCalc {
  fromUserId: string;
  toUserId: string;
  amountMinor: number;
  status: "settled" | "voided";
}

export interface MemberBalance {
  userId: string;
  paidMinor: number;
  shareMinor: number;
  netBeforeSettlementsMinor: number;
  settledOutMinor: number;
  settledInMinor: number;
  /** Positive => receives money; Negative => owes money */
  balanceMinor: number;
}

export interface SuggestedSettlement {
  fromUserId: string;
  toUserId: string;
  amountMinor: number;
}

export interface OutingBalanceSummary {
  totalExpensesMinor: number;
  totalSettledMinor: number;
  perMember: MemberBalance[];
  suggestedSettlements: SuggestedSettlement[];
}

/**
 * Convert a major currency input (e.g. "750.50" or 750.5) into exact integer minor units.
 */
export function parseAmountToMinor(input: string | number): number | null {
  const raw = typeof input === "number" ? input.toString() : input.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ""] = raw.split(".");
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor) || minor < 0) return null;
  return minor;
}

/**
 * Format integer minor units cleanly for display (defaults to INR ₹).
 */
export function formatMinorCurrency(amountMinor: number, currencyCode = "INR"): string {
  const abs = Math.abs(amountMinor) / 100;
  const formatted = new Intl.NumberFormat(currencyCode === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: amountMinor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(abs);
  return amountMinor < 0 ? `-${formatted}` : formatted;
}

/**
 * Deterministically split totalMinor equally across included participant IDs.
 * Remainder minor units are distributed +1 each in sorted userId order so the
 * sum always equals totalMinor with zero drift.
 */
export function splitEqual(totalMinor: number, includedUserIds: string[]): ExpenseShareEntry[] {
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) {
    throw new Error("Total amount must be a positive integer in minor units.");
  }
  const uniqueIds = Array.from(new Set(includedUserIds)).sort();
  if (uniqueIds.length === 0) {
    throw new Error("At least one participant must be included in the split.");
  }

  const base = Math.floor(totalMinor / uniqueIds.length);
  const remainder = totalMinor - base * uniqueIds.length;

  return uniqueIds.map((userId, index) => ({
    userId,
    shareAmountMinor: base + (index < remainder ? 1 : 0),
    isIncluded: true,
  }));
}

/**
 * Deterministically split totalMinor by percentage using the largest-remainder
 * (Hamilton) method so rounded shares sum strictly to totalMinor.
 */
export function splitByPercentages(
  totalMinor: number,
  entries: { userId: string; percentage: number }[],
): ExpenseShareEntry[] {
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) {
    throw new Error("Total amount must be a positive integer in minor units.");
  }
  if (entries.length === 0) {
    throw new Error("At least one participant is required.");
  }

  const percentSum = entries.reduce((sum, e) => sum + e.percentage, 0);
  if (Math.abs(percentSum - 100) > 0.01) {
    throw new Error(`Percentages must add up to 100% (currently ${percentSum.toFixed(2)}%).`);
  }

  const quotas = entries.map((entry, idx) => {
    if (entry.percentage < 0) {
      throw new Error("Percentages cannot be negative.");
    }
    const exact = (totalMinor * entry.percentage) / 100;
    const floor = Math.floor(exact);
    return {
      idx,
      userId: entry.userId,
      percentage: entry.percentage,
      floor,
      remainder: exact - floor,
    };
  });

  const floorSum = quotas.reduce((sum, q) => sum + q.floor, 0);
  let leftover = totalMinor - floorSum;

  const byRemainder = [...quotas].sort(
    (a, b) => b.remainder - a.remainder || a.userId.localeCompare(b.userId),
  );
  for (let i = 0; i < byRemainder.length && leftover > 0; i++) {
    byRemainder[i]!.floor += 1;
    leftover -= 1;
  }

  return quotas
    .sort((a, b) => a.idx - b.idx)
    .map((q) => ({
      userId: q.userId,
      shareAmountMinor: q.floor,
      percentage: q.percentage,
      isIncluded: q.percentage > 0,
    }));
}

/**
 * Validate a custom split where amounts are explicitly entered per participant.
 */
export function validateCustomSplit(
  totalMinor: number,
  entries: { userId: string; shareAmountMinor: number }[],
): ExpenseShareEntry[] {
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) {
    throw new Error("Total amount must be a positive integer in minor units.");
  }
  if (entries.length === 0) {
    throw new Error("At least one participant is required.");
  }
  let sum = 0;
  const result: ExpenseShareEntry[] = [];
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.shareAmountMinor) || entry.shareAmountMinor < 0) {
      throw new Error("Each custom share must be a non-negative integer amount.");
    }
    sum += entry.shareAmountMinor;
    result.push({
      userId: entry.userId,
      shareAmountMinor: entry.shareAmountMinor,
      isIncluded: entry.shareAmountMinor > 0,
    });
  }
  if (sum !== totalMinor) {
    throw new Error("Custom shares must add up exactly to the total expense amount.");
  }
  return result;
}

/**
 * A saved split becomes outdated when the live expense total or the current
 * group member set no longer matches the snapshot captured at split time.
 */
export function isSavedSplitOutdated(
  split: Pick<SavedExpenseSplit, "totalMinor" | "memberCount" | "shares"> | null | undefined,
  currentTotalMinor: number,
  currentMemberIds: string[],
): boolean {
  if (!split) return false;
  if (split.totalMinor !== currentTotalMinor) return true;

  const splitIds = Array.from(new Set(split.shares.map((s) => s.userId))).sort();
  const memberIds = Array.from(new Set(currentMemberIds)).sort();
  if (split.memberCount !== memberIds.length || splitIds.length !== memberIds.length) {
    return true;
  }
  return splitIds.some((id, index) => id !== memberIds[index]);
}

/**
 * Compute per-member totals, net balances, and minimal greedy settlements.
 * Tie-breaking is deterministic by userId for stable UI rendering and testing.
 * When a saved split exists, its shares replace per-expense shares so desktop
 * and mobile always display identical amounts.
 */
export function calculateOutingBalances(params: {
  memberIds: string[];
  expenses: ExpenseRecordForCalc[];
  settlements?: SettlementRecordForCalc[];
  splitShares?: SplitShareEntry[] | null;
}): OutingBalanceSummary {
  const map = new Map<
    string,
    { paidMinor: number; shareMinor: number; settledOutMinor: number; settledInMinor: number }
  >();

  const ensure = (userId: string) => {
    let record = map.get(userId);
    if (!record) {
      record = { paidMinor: 0, shareMinor: 0, settledOutMinor: 0, settledInMinor: 0 };
      map.set(userId, record);
    }
    return record;
  };

  for (const id of params.memberIds) ensure(id);

  const useSavedSplit = Array.isArray(params.splitShares);
  let totalExpensesMinor = 0;
  for (const expense of params.expenses) {
    totalExpensesMinor += expense.amountMinor;
    for (const payer of expense.payers) {
      ensure(payer.userId).paidMinor += payer.amountMinor;
    }
    if (!useSavedSplit) {
      for (const share of expense.shares) {
        if (share.isIncluded || share.shareAmountMinor > 0) {
          ensure(share.userId).shareMinor += share.shareAmountMinor;
        }
      }
    }
  }

  if (useSavedSplit) {
    for (const share of params.splitShares ?? []) {
      ensure(share.userId).shareMinor += share.shareAmountMinor;
    }
  }

  let totalSettledMinor = 0;
  for (const s of params.settlements ?? []) {
    if (s.status !== "settled") continue;
    totalSettledMinor += s.amountMinor;
    ensure(s.fromUserId).settledOutMinor += s.amountMinor;
    ensure(s.toUserId).settledInMinor += s.amountMinor;
  }

  const perMember: MemberBalance[] = Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([userId, r]) => {
      const netBeforeSettlementsMinor = r.paidMinor - r.shareMinor;
      // Paying a settlement increases your net balance (reduces debt); receiving decreases receivable.
      const balanceMinor = netBeforeSettlementsMinor + r.settledOutMinor - r.settledInMinor;
      return {
        userId,
        paidMinor: r.paidMinor,
        shareMinor: r.shareMinor,
        netBeforeSettlementsMinor,
        settledOutMinor: r.settledOutMinor,
        settledInMinor: r.settledInMinor,
        balanceMinor,
      };
    });

  // Optimize settlements using greedy largest-debtor to largest-creditor matching.
  const debtors = perMember
    .filter((m) => m.balanceMinor < 0)
    .map((m) => ({ userId: m.userId, remaining: -m.balanceMinor }))
    .sort((a, b) => b.remaining - a.remaining || a.userId.localeCompare(b.userId));

  const creditors = perMember
    .filter((m) => m.balanceMinor > 0)
    .map((m) => ({ userId: m.userId, remaining: m.balanceMinor }))
    .sort((a, b) => b.remaining - a.remaining || a.userId.localeCompare(b.userId));

  const suggestedSettlements: SuggestedSettlement[] = [];
  let di = 0;
  let ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const debtor = debtors[di]!;
    const creditor = creditors[ci]!;
    const amountMinor = Math.min(debtor.remaining, creditor.remaining);
    if (amountMinor > 0) {
      suggestedSettlements.push({
        fromUserId: debtor.userId,
        toUserId: creditor.userId,
        amountMinor,
      });
    }
    debtor.remaining -= amountMinor;
    creditor.remaining -= amountMinor;
    if (debtor.remaining === 0) di += 1;
    if (creditor.remaining === 0) ci += 1;
  }

  return {
    totalExpensesMinor,
    totalSettledMinor,
    perMember,
    suggestedSettlements,
  };
}
