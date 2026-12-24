import { describe, expect, it } from "vitest";
import {
  calculateOutingBalances,
  parseAmountToMinor,
  splitByPercentages,
  splitEqual,
  validateCustomSplit,
} from "@/features/expenses/calculations";

describe("Deterministic expense calculation engine", () => {
  it("matches the canonical 4-friend ₹3,000 example exactly", () => {
    const total = 300000; // ₹3,000.00
    const shares = splitEqual(total, ["A", "B", "C", "D"]);
    expect(shares.map((s) => s.shareAmountMinor)).toEqual([75000, 75000, 75000, 75000]);

    const summary = calculateOutingBalances({
      memberIds: ["A", "B", "C", "D"],
      expenses: [
        {
          id: "exp-1",
          amountMinor: total,
          payers: [
            { userId: "A", amountMinor: 80000 },
            { userId: "B", amountMinor: 120000 },
            { userId: "C", amountMinor: 40000 },
            { userId: "D", amountMinor: 60000 },
          ],
          shares,
        },
      ],
    });

    const byId = Object.fromEntries(summary.perMember.map((m) => [m.userId, m.balanceMinor]));
    expect(summary.totalExpensesMinor).toBe(300000);
    expect(byId).toEqual({
      A: 5000, // receives ₹50
      B: 45000, // receives ₹450
      C: -35000, // owes ₹350
      D: -15000, // owes ₹150
    });

    expect(summary.suggestedSettlements).toEqual([
      { fromUserId: "C", toUserId: "B", amountMinor: 35000 },
      { fromUserId: "D", toUserId: "B", amountMinor: 10000 },
      { fromUserId: "D", toUserId: "A", amountMinor: 5000 },
    ]);
  });

  it("handles rounding drift deterministically on equal splits", () => {
    const shares = splitEqual(10000, ["u3", "u1", "u2"]); // ₹100 / 3
    expect(shares.reduce((s, x) => s + x.shareAmountMinor, 0)).toBe(10000);
    expect(shares).toEqual([
      { userId: "u1", shareAmountMinor: 3334, isIncluded: true },
      { userId: "u2", shareAmountMinor: 3333, isIncluded: true },
      { userId: "u3", shareAmountMinor: 3333, isIncluded: true },
    ]);
  });

  it("handles percentage splits with largest-remainder method", () => {
    const shares = splitByPercentages(1000, [
      { userId: "A", percentage: 33.33 },
      { userId: "B", percentage: 33.33 },
      { userId: "C", percentage: 33.34 },
    ]);
    expect(shares.reduce((s, x) => s + x.shareAmountMinor, 0)).toBe(1000);
    expect(() =>
      splitByPercentages(1000, [
        { userId: "A", percentage: 50 },
        { userId: "B", percentage: 40 },
      ]),
    ).toThrow(/100%/);
  });

  it("validates custom splits strictly", () => {
    const ok = validateCustomSplit(50000, [
      { userId: "A", shareAmountMinor: 30000 },
      { userId: "B", shareAmountMinor: 20000 },
    ]);
    expect(ok).toHaveLength(2);
    expect(() =>
      validateCustomSplit(50000, [
        { userId: "A", shareAmountMinor: 30000 },
        { userId: "B", shareAmountMinor: 19999 },
      ]),
    ).toThrow(/exactly/);
  });

  it("accounts for excluded participants and recorded settlements", () => {
    const shares = splitEqual(90000, ["A", "B"]); // C excluded
    const afterSettle = calculateOutingBalances({
      memberIds: ["A", "B", "C"],
      expenses: [
        {
          id: "e-1",
          amountMinor: 90000,
          payers: [{ userId: "A", amountMinor: 90000 }],
          shares,
        },
      ],
      settlements: [
        { fromUserId: "B", toUserId: "A", amountMinor: 45000, status: "settled" },
        { fromUserId: "B", toUserId: "A", amountMinor: 45000, status: "voided" }, // ignored!
      ],
    });

    const byId = Object.fromEntries(afterSettle.perMember.map((m) => [m.userId, m.balanceMinor]));
    expect(byId).toEqual({ A: 0, B: 0, C: 0 });
    expect(afterSettle.suggestedSettlements).toEqual([]);
    expect(afterSettle.totalSettledMinor).toBe(45000);
  });

  it("parses currency inputs safely without float errors", () => {
    expect(parseAmountToMinor("750.50")).toBe(75050);
    expect(parseAmountToMinor("19.99")).toBe(1999);
    expect(parseAmountToMinor("0.1")).toBe(10);
    expect(parseAmountToMinor("-5")).toBeNull();
    expect(parseAmountToMinor("12.345")).toBeNull();
    expect(parseAmountToMinor("abc")).toBeNull();
  });
});
