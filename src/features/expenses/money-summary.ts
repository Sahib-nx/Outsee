import {
  formatMinorCurrency,
  type OutingBalanceSummary,
  type SavedExpenseSplit,
} from "@/features/expenses/calculations";
import type { ExpenseCategory } from "@/types/database";

export interface MoneySummaryExpenseInput {
  amountMinor: number;
  category: ExpenseCategory;
}

export interface MoneySummaryMemberInput {
  userId: string;
  displayName: string;
}

export interface MoneySummaryCanonicalInput {
  currencyCode: string;
  totalExpensesMinor: number;
  totalSettledMinor: number;
  categoryTotals: { category: ExpenseCategory; amountMinor: number }[];
  biggestCategory: { category: ExpenseCategory; amountMinor: number } | null;
  splitActive: boolean;
  splitOutdated: boolean;
  perMember: {
    userId: string;
    name: string;
    paidMinor: number;
    shareMinor: number;
    balanceMinor: number;
  }[];
  stillToPay: {
    fromUserId: string;
    fromName: string;
    toUserId: string;
    toName: string;
    amountMinor: number;
  }[];
}

export interface OutingMoneySummaryView {
  outingId: string;
  inputHash: string;
  summary: string | null;
  status: "pending" | "ready" | "failed";
  provider: "gemini" | "nemotron" | null;
  model: string | null;
  generatedAt: string | null;
  errorCode: string | null;
  claimedAt: string | null;
  /** True only when status === 'ready', summary is non-empty, and inputHash matches current numbers. */
  matchesCurrent: boolean;
}

/** Stuck pending rows can be retried after this many milliseconds. */
export const MONEY_SUMMARY_PENDING_STALE_MS = 90_000;

export function buildCanonicalMoneySummaryInput(params: {
  currencyCode: string;
  expenses: MoneySummaryExpenseInput[];
  members: MoneySummaryMemberInput[];
  summary: OutingBalanceSummary;
  split: SavedExpenseSplit | null;
  splitOutdated: boolean;
}): MoneySummaryCanonicalInput {
  const nameOf = (id: string) =>
    params.members.find((m) => m.userId === id)?.displayName ?? "Member";

  const catMap = new Map<ExpenseCategory, number>();
  for (const e of params.expenses) {
    if (e.amountMinor <= 0) continue;
    catMap.set(e.category, (catMap.get(e.category) ?? 0) + e.amountMinor);
  }

  const categoryTotals = Array.from(catMap.entries())
    .map(([category, amountMinor]) => ({ category, amountMinor }))
    .sort((a, b) => b.amountMinor - a.amountMinor || a.category.localeCompare(b.category));

  const perMember = [...params.summary.perMember]
    .sort((a, b) => a.userId.localeCompare(b.userId))
    .map((m) => ({
      userId: m.userId,
      name: nameOf(m.userId),
      paidMinor: m.paidMinor,
      shareMinor: m.shareMinor,
      balanceMinor: m.balanceMinor,
    }));

  const stillToPay = [...params.summary.suggestedSettlements]
    .sort(
      (a, b) =>
        a.fromUserId.localeCompare(b.fromUserId) ||
        a.toUserId.localeCompare(b.toUserId) ||
        a.amountMinor - b.amountMinor,
    )
    .map((s) => ({
      fromUserId: s.fromUserId,
      fromName: nameOf(s.fromUserId),
      toUserId: s.toUserId,
      toName: nameOf(s.toUserId),
      amountMinor: s.amountMinor,
    }));

  return {
    currencyCode: params.currencyCode,
    totalExpensesMinor: params.summary.totalExpensesMinor,
    totalSettledMinor: params.summary.totalSettledMinor,
    categoryTotals,
    biggestCategory: categoryTotals[0] ?? null,
    splitActive: Boolean(params.split),
    splitOutdated: params.splitOutdated,
    perMember,
    stillToPay,
  };
}

/**
 * Pure Web/Node-compatible deterministic SHA-256 hash of canonical calculated inputs.
 * Never depends on free-text expense descriptions so unrelated edits don't trigger AI calls.
 */
export async function computeMoneyInputHash(input: MoneySummaryCanonicalInput): Promise<string> {
  const payload = JSON.stringify({
    c: input.currencyCode,
    t: input.totalExpensesMinor,
    s: input.totalSettledMinor,
    cats: input.categoryTotals.map((x) => [x.category, x.amountMinor]),
    split: input.splitActive,
    stale: input.splitOutdated,
    m: input.perMember.map((x) => [x.userId, x.paidMinor, x.shareMinor, x.balanceMinor]),
    p: input.stillToPay.map((x) => [x.fromUserId, x.toUserId, x.amountMinor]),
  });

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Build a minimal, factual narration prompt strictly from app/DB-calculated values.
 * Zero free-text expense descriptions or private notes are sent.
 */
export function buildMoneySummaryPrompt(input: MoneySummaryCanonicalInput): string {
  const fmt = (minor: number) => formatMinorCurrency(minor, input.currencyCode);
  const lines = [
    `Total expenses: ${fmt(input.totalExpensesMinor)}`,
    `Already settled: ${fmt(input.totalSettledMinor)}`,
    input.biggestCategory
      ? `Biggest category: ${input.biggestCategory.category} (${fmt(input.biggestCategory.amountMinor)})`
      : "Biggest category: none",
    `Categories: ${input.categoryTotals.map((c) => `${c.category} ${fmt(c.amountMinor)}`).join(", ") || "none"}`,
    input.splitOutdated
      ? "Split status: OUTDATED (total or members changed; owner must split again before settling)."
      : input.splitActive
        ? "Split status: up to date."
        : "Split status: not split yet.",
    `Still to pay: ${
      input.stillToPay.length > 0
        ? input.stillToPay
            .map((t) => `${t.fromName} pays ${t.toName} ${fmt(t.amountMinor)}`)
            .join("; ")
        : "Everyone is settled up."
    }`,
  ];
  return lines.join("\n");
}

export function isMoneySummaryPendingStuck(
  claimedAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!claimedAt) return true;
  const ts = new Date(claimedAt).getTime();
  if (!Number.isFinite(ts)) return true;
  return nowMs - ts >= MONEY_SUMMARY_PENDING_STALE_MS;
}

export function shouldShowMoneySummary(
  row: { status: string; summary: string | null; input_hash: string } | null | undefined,
  currentInputHash: string,
): boolean {
  return Boolean(
    row &&
    row.status === "ready" &&
    typeof row.summary === "string" &&
    row.summary.trim().length > 0 &&
    row.input_hash === currentInputHash,
  );
}
