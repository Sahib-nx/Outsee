import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { mockSetEnabled, mockRetry } = vi.hoisted(() => ({
  mockSetEnabled: vi.fn(),
  mockRetry: vi.fn(),
}));

vi.mock("@/features/expenses/actions", () => ({
  setGroupMoneySummaryEnabledAction: mockSetEnabled,
  retryOutingMoneySummaryAction: mockRetry,
}));

import {
  buildCanonicalMoneySummaryInput,
  buildMoneySummaryPrompt,
  computeMoneyInputHash,
  isMoneySummaryPendingStuck,
  shouldShowMoneySummary,
} from "@/features/expenses/money-summary";
import { MoneyAiSummaryCard } from "@/features/expenses/components/money-ai-summary-card";

const OUTING_ID = "11111111-1111-4111-8111-111111111111";
const GROUP_ID = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AI Money Summary deterministic hashing & guards", () => {
  const baseArgs = {
    currencyCode: "INR",
    expenses: [
      { amountMinor: 80000, category: "food" as const },
      { amountMinor: 20000, category: "transport" as const },
    ],
    members: [
      { userId: "u-sara", displayName: "Sara" },
      { userId: "u-aman", displayName: "Aman" },
    ],
    summary: {
      totalExpensesMinor: 100000,
      totalSettledMinor: 0,
      perMember: [
        {
          userId: "u-sara",
          paidMinor: 0,
          shareMinor: 50000,
          netBeforeSettlementsMinor: -50000,
          settledOutMinor: 0,
          settledInMinor: 0,
          balanceMinor: -50000,
        },
        {
          userId: "u-aman",
          paidMinor: 100000,
          shareMinor: 50000,
          netBeforeSettlementsMinor: 50000,
          settledOutMinor: 0,
          settledInMinor: 0,
          balanceMinor: 50000,
        },
      ],
      suggestedSettlements: [{ fromUserId: "u-sara", toUserId: "u-aman", amountMinor: 50000 }],
    },
    split: {
      totalMinor: 100000,
      memberCount: 2,
      shares: [
        { userId: "u-sara", shareAmountMinor: 50000 },
        { userId: "u-aman", shareAmountMinor: 50000 },
      ],
      splitAt: "2026-12-24T00:00:00Z",
      splitBy: "u-aman",
    },
    splitOutdated: false,
  };

  it("produces stable SHA-256 hash and changes when numbers or split state change", async () => {
    const a = buildCanonicalMoneySummaryInput(baseArgs);
    const b = buildCanonicalMoneySummaryInput({ ...baseArgs });
    const h1 = await computeMoneyInputHash(a);
    const h2 = await computeMoneyInputHash(b);
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);

    const stale = buildCanonicalMoneySummaryInput({ ...baseArgs, splitOutdated: true });
    expect(await computeMoneyInputHash(stale)).not.toBe(h1);

    const prompt = buildMoneySummaryPrompt(a);
    expect(prompt).toContain("Biggest category: food");
    expect(prompt).toContain("Sara pays Aman ₹500");
  });

  it("detects stuck pending rows and blocks showing stale or non-ready summaries", () => {
    const now = Date.parse("2026-12-24T12:00:00Z");
    expect(isMoneySummaryPendingStuck("2026-12-24T11:59:30Z", now)).toBe(false);
    expect(isMoneySummaryPendingStuck("2026-12-24T11:57:00Z", now)).toBe(true);
    expect(isMoneySummaryPendingStuck(null, now)).toBe(true);

    expect(
      shouldShowMoneySummary({ status: "ready", summary: "Fresh", input_hash: "abc" }, "abc"),
    ).toBe(true);
    expect(
      shouldShowMoneySummary({ status: "ready", summary: "Stale", input_hash: "old" }, "abc"),
    ).toBe(false);
    expect(
      shouldShowMoneySummary({ status: "pending", summary: "Old", input_hash: "abc" }, "abc"),
    ).toBe(false);
  });
});

describe("MoneyAiSummaryCard UI & owner-only controls", () => {
  it("hides completely from non-owners when no matching ready summary exists", () => {
    const { container } = render(
      <MoneyAiSummaryCard
        outingId={OUTING_ID}
        groupId={GROUP_ID}
        isOwner={false}
        enabled
        summary={{
          outingId: OUTING_ID,
          inputHash: "old",
          summary: null,
          status: "failed",
          provider: "gemini",
          model: null,
          generatedAt: null,
          errorCode: "timeout",
          claimedAt: null,
          matchesCurrent: false,
        }}
        hasExpenses
        onUpdated={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("lets owner toggle summary on (off by default) and retry failed or stuck pending summaries", async () => {
    mockSetEnabled.mockResolvedValueOnce({ ok: true, data: { enabled: true }, message: "Enabled" });
    mockRetry.mockResolvedValueOnce({ ok: true, data: { outcome: "ready" }, message: "Updated" });
    const onUpdated = vi.fn();

    const { rerender } = render(
      <MoneyAiSummaryCard
        outingId={OUTING_ID}
        groupId={GROUP_ID}
        isOwner
        enabled={false}
        summary={null}
        hasExpenses
        onUpdated={onUpdated}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => {
      expect(mockSetEnabled).toHaveBeenCalledWith(GROUP_ID, OUTING_ID, true);
    });

    rerender(
      <MoneyAiSummaryCard
        outingId={OUTING_ID}
        groupId={GROUP_ID}
        isOwner
        enabled
        summary={{
          outingId: OUTING_ID,
          inputHash: "h1",
          summary: null,
          status: "pending",
          provider: "nemotron",
          model: null,
          generatedAt: null,
          errorCode: null,
          claimedAt: "2020-01-01T00:00:00Z", // stuck pending
          matchesCurrent: false,
        }}
        hasExpenses
        onUpdated={onUpdated}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(mockRetry).toHaveBeenCalledWith(OUTING_ID);
    });
  });

  it("shows summary text to members only when matchesCurrent is true", () => {
    render(
      <MoneyAiSummaryCard
        outingId={OUTING_ID}
        groupId={GROUP_ID}
        isOwner={false}
        enabled
        summary={{
          outingId: OUTING_ID,
          inputHash: "h1",
          summary: "Food is the biggest category at ₹800. Sara still pays Aman ₹500.",
          status: "ready",
          provider: "gemini",
          model: "gemini-3.5-flash-lite",
          generatedAt: "2026-12-24T12:00:00Z",
          errorCode: null,
          claimedAt: null,
          matchesCurrent: true,
        }}
        hasExpenses
        onUpdated={vi.fn()}
      />,
    );
    expect(screen.getByText(/Food is the biggest category/)).toBeInTheDocument();
  });
});

describe("Migration 000011 SQL guardrails", () => {
  it("defaults owner toggle to off, restricts writes to owner/service-role, and publishes Realtime", () => {
    const sql = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261224000011_money_ai_summaries.sql"),
      "utf8",
    );
    expect(sql).toContain("money_ai_summary_enabled boolean not null default false");
    expect(sql).toContain("set_group_money_ai_summary_enabled");
    expect(sql).toContain("role = 'owner'");
    expect(sql).toContain(
      "revoke insert, update, delete, truncate on public.outing_money_summaries from authenticated",
    );
    expect(sql).toContain(
      "alter publication supabase_realtime add table public.outing_money_summaries",
    );
  });
});
