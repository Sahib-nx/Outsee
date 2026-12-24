import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const {
  mockRefresh,
  mockRecordExpenseAction,
  mockRecordSettlementAction,
  mockDeleteExpenseAction,
  mockVoidSettlementAction,
  mockSplitOutingExpenseTotalAction,
} = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockRecordExpenseAction: vi.fn(),
  mockRecordSettlementAction: vi.fn(),
  mockDeleteExpenseAction: vi.fn(),
  mockVoidSettlementAction: vi.fn(),
  mockSplitOutingExpenseTotalAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

vi.mock("@/features/expenses/actions", () => ({
  recordExpenseAction: mockRecordExpenseAction,
  recordSettlementAction: mockRecordSettlementAction,
  deleteExpenseAction: mockDeleteExpenseAction,
  voidSettlementAction: mockVoidSettlementAction,
  splitOutingExpenseTotalAction: mockSplitOutingExpenseTotalAction,
}));

import { ExpensesPanel } from "@/features/expenses/components/expenses-panel";
import type { OutingExpensesData } from "@/features/expenses/queries";

const MEMBERS = [
  { userId: "u1", displayName: "Aarav", avatarUrl: null },
  { userId: "u2", displayName: "Maya", avatarUrl: null },
  { userId: "u3", displayName: "Sara", avatarUrl: null },
];

function makeData(overrides?: Partial<OutingExpensesData>): OutingExpensesData {
  return {
    currencyCode: "INR",
    expenses: [
      {
        id: "e1",
        description: "Homestay booking",
        amountMinor: 100000,
        currencyCode: "INR",
        category: "stay",
        splitMethod: "equal",
        expenseDate: "2026-12-24",
        receiptUrl: null,
        notes: null,
        createdBy: "u1",
        payers: [{ userId: "u1", amountMinor: 100000 }],
        shares: [
          { userId: "u1", shareAmountMinor: 50000, percentage: null, isIncluded: true },
          { userId: "u2", shareAmountMinor: 50000, percentage: null, isIncluded: true },
        ],
      },
    ],
    settlements: [],
    split: {
      totalMinor: 100000,
      currencyCode: "INR",
      memberCount: 2,
      shares: [
        { userId: "u1", shareAmountMinor: 50000 },
        { userId: "u2", shareAmountMinor: 50000 },
      ],
      splitBy: "u1",
      splitAt: "2026-12-24T10:00:00.000Z",
    },
    splitOutdated: false,
    summary: {
      totalExpensesMinor: 100000,
      totalSettledMinor: 0,
      perMember: [
        {
          userId: "u1",
          paidMinor: 100000,
          shareMinor: 50000,
          netBeforeSettlementsMinor: 50000,
          settledOutMinor: 0,
          settledInMinor: 0,
          balanceMinor: 50000,
        },
        {
          userId: "u2",
          paidMinor: 0,
          shareMinor: 50000,
          netBeforeSettlementsMinor: -50000,
          settledOutMinor: 0,
          settledInMinor: 0,
          balanceMinor: -50000,
        },
      ],
      suggestedSettlements: [
        { fromUserId: "u2", toUserId: "u3", amountMinor: 10000 },
        { fromUserId: "u2", toUserId: "u1", amountMinor: 50000 },
      ],
    },
    ...overrides,
  };
}

function renderPanel(options?: { data?: OutingExpensesData; isOwner?: boolean }) {
  return render(
    <ExpensesPanel
      outingId="11111111-1111-4111-8111-111111111111"
      data={options?.data ?? makeData()}
      members={MEMBERS}
      currentUserId="u1"
      isAdmin={false}
      isOwner={options?.isOwner ?? false}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSplitOutingExpenseTotalAction.mockResolvedValue({
    ok: true,
    data: { totalMinor: 100000, memberCount: 2 },
    message: "Total split equally.",
  });
});

describe("ExpensesPanel who pays whom", () => {
  it("puts the current member's transfer first and highlights it", () => {
    renderPanel();

    expect(screen.getByText("Who pays whom")).toBeInTheDocument();
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Maya pays Aarav ₹500");
    expect(rows[0]).toHaveAttribute("data-own", "true");
    expect(rows[1]).toHaveTextContent("Maya pays Sara ₹100");
    expect(rows[1]).not.toHaveAttribute("data-own");
  });

  it("shows the split action only to the group owner and lets them split", async () => {
    const { unmount } = renderPanel({ isOwner: false });
    expect(screen.queryByRole("button", { name: "Split again" })).not.toBeInTheDocument();
    unmount();

    renderPanel({ data: makeData({ split: null }), isOwner: true });
    fireEvent.click(screen.getByRole("button", { name: "Split total" }));

    await waitFor(() => {
      expect(mockSplitOutingExpenseTotalAction).toHaveBeenCalledWith(
        "11111111-1111-4111-8111-111111111111",
      );
    });
    expect(mockRefresh).toHaveBeenCalled();
  });

  it("shows the outdated warning and disables settling when the split is stale", () => {
    renderPanel({ data: makeData({ splitOutdated: true }), isOwner: true });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Total or members changed. Ask the group owner to split again before settling.",
    );
    expect(screen.getByRole("button", { name: "Split again" })).toBeEnabled();
    const markSettledButtons = screen.getAllByRole("button", { name: "Mark settled" });
    expect(markSettledButtons.length).toBeGreaterThan(0);
    for (const button of markSettledButtons) {
      expect(button).toBeDisabled();
    }
  });
});
