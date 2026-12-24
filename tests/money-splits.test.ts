import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  calculateOutingBalances,
  isSavedSplitOutdated,
  splitEqual,
  type SavedExpenseSplit,
} from "@/features/expenses/calculations";

const migrationSql = fs.readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/20261224000010_money_splits.sql"),
  "utf8",
);

const MEMBERS = ["A", "B", "C", "D"];

function makeExpense(
  id: string,
  payerId: string,
  amountMinor: number,
): {
  id: string;
  amountMinor: number;
  payers: { userId: string; amountMinor: number }[];
  shares: [];
} {
  return {
    id,
    amountMinor,
    payers: [{ userId: payerId, amountMinor }],
    shares: [],
  };
}

describe("Money split calculations and migration guardrails", () => {
  it("rounds equal shares so shares add up exactly to the total", () => {
    const shares = splitEqual(10000, ["u3", "u1", "u2"]);
    expect(shares.reduce((sum, share) => sum + share.shareAmountMinor, 0)).toBe(10000);
    expect(shares).toEqual([
      { userId: "u1", shareAmountMinor: 3334, isIncluded: true },
      { userId: "u2", shareAmountMinor: 3333, isIncluded: true },
      { userId: "u3", shareAmountMinor: 3333, isIncluded: true },
    ]);

    const summary = calculateOutingBalances({
      memberIds: ["u1", "u2", "u3"],
      expenses: [makeExpense("e1", "u1", 10000)],
      splitShares: shares,
    });

    expect(summary.totalExpensesMinor).toBe(10000);
    expect(summary.perMember.reduce((sum, member) => sum + member.shareMinor, 0)).toBe(10000);
    expect(summary.perMember.reduce((sum, member) => sum + member.balanceMinor, 0)).toBe(0);
    expect(summary.suggestedSettlements).toEqual([
      { fromUserId: "u2", toUserId: "u1", amountMinor: 3333 },
      { fromUserId: "u3", toUserId: "u1", amountMinor: 3333 },
    ]);
  });

  it("uses the saved split shares for summary balances so desktop and mobile match", () => {
    const summary = calculateOutingBalances({
      memberIds: ["A", "B"],
      expenses: [
        {
          id: "legacy",
          amountMinor: 100000,
          payers: [{ userId: "A", amountMinor: 100000 }],
          // Legacy per-expense custom shares that differ from the saved outing split.
          shares: [
            { userId: "A", shareAmountMinor: 30000, isIncluded: true },
            { userId: "B", shareAmountMinor: 70000, isIncluded: true },
          ],
        },
      ],
      splitShares: [
        { userId: "A", shareAmountMinor: 50000 },
        { userId: "B", shareAmountMinor: 50000 },
      ],
    });

    expect(Object.fromEntries(summary.perMember.map((m) => [m.userId, m.shareMinor]))).toEqual({
      A: 50000,
      B: 50000,
    });
    expect(summary.suggestedSettlements).toEqual([
      { fromUserId: "B", toUserId: "A", amountMinor: 50000 },
    ]);
  });

  it("keeps recorded payments when splitting again after the total changes", () => {
    const expensesBefore = [
      makeExpense("e1", "A", 140000),
      makeExpense("e2", "B", 60000),
      makeExpense("e3", "C", 100000),
      makeExpense("e4", "D", 100000),
    ];
    const firstSplit = splitEqual(400000, MEMBERS);
    const settlement = {
      fromUserId: "B",
      toUserId: "A",
      amountMinor: 40000,
      status: "settled" as const,
    };

    const before = calculateOutingBalances({
      memberIds: MEMBERS,
      expenses: expensesBefore,
      settlements: [settlement],
      splitShares: firstSplit,
    });
    expect(before.perMember.every((m) => m.balanceMinor === 0)).toBe(true);

    const expensesAfter = [...expensesBefore, makeExpense("e5", "C", 40000)];
    const secondSplit = splitEqual(440000, MEMBERS);
    expect(secondSplit.reduce((sum, share) => sum + share.shareAmountMinor, 0)).toBe(440000);

    const after = calculateOutingBalances({
      memberIds: MEMBERS,
      expenses: expensesAfter,
      settlements: [settlement],
      splitShares: secondSplit,
    });

    expect(after.totalExpensesMinor).toBe(440000);
    expect(after.totalSettledMinor).toBe(40000);
    expect(Object.fromEntries(after.perMember.map((m) => [m.userId, m.balanceMinor]))).toEqual({
      A: -10000,
      B: -10000,
      C: 30000,
      D: -10000,
    });
    expect(after.suggestedSettlements).toEqual([
      { fromUserId: "A", toUserId: "C", amountMinor: 10000 },
      { fromUserId: "B", toUserId: "C", amountMinor: 10000 },
      { fromUserId: "D", toUserId: "C", amountMinor: 10000 },
    ]);
  });

  it("marks results outdated when a member joins after a split and clears after re-split", () => {
    const initialMembers = ["A", "B", "C"];
    const initialShares = splitEqual(300000, initialMembers);
    const saved: SavedExpenseSplit = {
      totalMinor: 300000,
      memberCount: 3,
      shares: initialShares.map((s) => ({
        userId: s.userId,
        shareAmountMinor: s.shareAmountMinor,
      })),
      splitAt: "2026-12-24T10:00:00.000Z",
      splitBy: "A",
    };

    expect(isSavedSplitOutdated(saved, 300000, initialMembers)).toBe(false);
    expect(isSavedSplitOutdated(saved, 300000, [...initialMembers, "D"])).toBe(true);
    expect(isSavedSplitOutdated(saved, 300001, initialMembers)).toBe(true);

    const updatedShares = splitEqual(300000, [...initialMembers, "D"]);
    const updated: SavedExpenseSplit = {
      ...saved,
      memberCount: 4,
      shares: updatedShares.map((s) => ({
        userId: s.userId,
        shareAmountMinor: s.shareAmountMinor,
      })),
    };
    expect(updatedShares.map((s) => s.shareAmountMinor)).toEqual([75000, 75000, 75000, 75000]);
    expect(isSavedSplitOutdated(updated, 300000, [...initialMembers, "D"])).toBe(false);
  });

  it("validates receipt paths against the outing on both create and edit", () => {
    const validator =
      migrationSql.match(
        /create or replace function public\.is_valid_outing_receipt_path[\s\S]*?\$\$;/,
      )?.[0] ?? "";
    expect(validator).toContain("split_part(p_receipt_path, '/', 1) = p_outing_id::text");
    expect(validator).toContain("position('..' in p_receipt_path) = 0");

    const createFn =
      migrationSql.match(
        /create or replace function public\.record_outing_expense[\s\S]*?\$\$;/,
      )?.[0] ?? "";
    expect(createFn).toContain(
      "not public.is_valid_outing_receipt_path(p_outing_id, v_receipt_path)",
    );
    expect(createFn).toContain("Receipt path must belong to this outing.");

    const updateFn =
      migrationSql.match(
        /create or replace function public\.update_outing_expense[\s\S]*?\$\$;/,
      )?.[0] ?? "";
    expect(updateFn).toContain(
      "not public.is_valid_outing_receipt_path(p_outing_id, v_receipt_path)",
    );
    expect(updateFn).toContain("Receipt path must belong to this outing.");
    expect(updateFn).toContain("receipt_path = coalesce(v_receipt_path, receipt_path)");
  });

  it("requires current members and outing-scoped idempotency when recording settlements", () => {
    const settlementFn =
      migrationSql.match(
        /create or replace function public\.record_outing_settlement[\s\S]*?\$\$;/,
      )?.[0] ?? "";

    expect(settlementFn).toContain("where o.id = p_outing_id and gm.user_id = p_from_user_id");
    expect(settlementFn).toContain("where o.id = p_outing_id and gm.user_id = p_to_user_id");
    expect(settlementFn).toContain(
      "Both payer and recipient must be current members of this outing.",
    );
    expect(settlementFn).toMatch(
      /where outing_id = p_outing_id\s+and idempotency_key = p_idempotency_key/,
    );

    // Original settlement checks remain intact.
    expect(settlementFn).toContain("Authentication required");
    expect(settlementFn).toContain("if not public.is_outing_member(p_outing_id) then");
    expect(settlementFn).toContain(
      "v_caller not in (p_from_user_id, p_to_user_id) and not public.is_outing_admin(p_outing_id)",
    );
    expect(settlementFn).toContain("if p_from_user_id = p_to_user_id then");
    expect(settlementFn).toContain("Settlement amount must be greater than zero");
    expect(settlementFn).toContain("if public.outing_expense_split_is_stale(p_outing_id) then");
  });

  it("enforces owner-only splitting, own-expense editing and stale-split settlement guards in SQL", () => {
    expect(migrationSql).toContain("create table public.outing_expense_splits");
    expect(migrationSql).toContain(
      "alter table public.outing_expense_splits enable row level security;",
    );
    expect(migrationSql).toContain('create policy "expense_splits_select_member"');

    const ownerFn =
      migrationSql.match(/create or replace function public\.is_outing_owner[\s\S]*?\$\$;/)?.[0] ??
      "";
    expect(ownerFn).toContain("gm.role = 'owner'");
    expect(ownerFn).not.toContain("admin");

    expect(migrationSql).toContain("if not public.is_outing_owner(p_outing_id) then");
    expect(migrationSql).toContain("Only the group owner can split the total.");
    expect(migrationSql).toContain("Only the member who added this expense can edit it.");
    expect(migrationSql).toContain("if public.outing_expense_split_is_stale(p_outing_id) then");
    expect(migrationSql).toContain(
      "Total or members changed. Ask the group owner to split again before settling.",
    );
    expect(migrationSql).toContain("revoke all on function public.save_outing_expense_split");
    expect(migrationSql).toContain("revoke all on function public.update_outing_expense");
  });

  it("publishes money tables for Realtime so members receive live updates", () => {
    for (const table of [
      "outing_expenses",
      "outing_expense_payers",
      "outing_expense_shares",
      "outing_settlements",
      "outing_expense_splits",
      "group_members",
    ]) {
      expect(migrationSql).toContain(
        `alter publication supabase_realtime add table public.${table};`,
      );
    }
    // Money deletes are subscribed unfiltered and trigger a refetch, so default identity is enough.
    expect(migrationSql).not.toMatch(/replica identity full/i);
  });
});
