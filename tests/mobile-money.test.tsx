import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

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

import { calculateOutingBalances } from "@/features/expenses/calculations";
import { MobileMoneyPanel } from "@/features/expenses/components/mobile-money-panel";
import type { OutingExpensesData } from "@/features/expenses/queries";

const MEMBERS = [
  { userId: "u1", displayName: "Aarav", avatarUrl: null },
  { userId: "u2", displayName: "Maya", avatarUrl: null },
];

const EXTRA_MEMBERS = [
  ...MEMBERS,
  { userId: "u3", displayName: "Sara", avatarUrl: null },
  { userId: "u4", displayName: "Aman", avatarUrl: null },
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
        receiptUrl: "https://example.com/receipt.pdf",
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
    split: null,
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
      suggestedSettlements: [{ fromUserId: "u2", toUserId: "u1", amountMinor: 50000 }],
    },
    ...overrides,
  };
}

function makeEmptyData(): OutingExpensesData {
  return makeData({
    expenses: [],
    summary: {
      totalExpensesMinor: 0,
      totalSettledMinor: 0,
      perMember: MEMBERS.map((member) => ({
        userId: member.userId,
        paidMinor: 0,
        shareMinor: 0,
        netBeforeSettlementsMinor: 0,
        settledOutMinor: 0,
        settledInMinor: 0,
        balanceMinor: 0,
      })),
      suggestedSettlements: [],
    },
  });
}

function makeSavedSplit(): NonNullable<OutingExpensesData["split"]> {
  return {
    totalMinor: 100000,
    currencyCode: "INR",
    memberCount: 2,
    shares: [
      { userId: "u1", shareAmountMinor: 50000 },
      { userId: "u2", shareAmountMinor: 50000 },
    ],
    splitBy: "u1",
    splitAt: "2026-12-24T10:00:00.000Z",
  };
}

function renderPanel(options?: {
  data?: OutingExpensesData;
  members?: typeof MEMBERS;
  currentUserId?: string;
  isAdmin?: boolean;
  isOwner?: boolean;
}) {
  return render(
    <MobileMoneyPanel
      outingId="11111111-1111-4111-8111-111111111111"
      data={options?.data ?? makeData()}
      members={options?.members ?? MEMBERS}
      currentUserId={options?.currentUserId ?? "u1"}
      isAdmin={options?.isAdmin ?? false}
      isOwner={options?.isOwner ?? false}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRecordExpenseAction.mockResolvedValue({
    ok: true,
    data: { expenseId: "new-expense" },
    message: "Expense recorded.",
  });
  mockRecordSettlementAction.mockResolvedValue({
    ok: true,
    data: { settlementId: "new-settlement" },
    message: "Settlement recorded.",
  });
  mockDeleteExpenseAction.mockResolvedValue({
    ok: true,
    data: undefined,
    message: "Expense removed.",
  });
  mockVoidSettlementAction.mockResolvedValue({
    ok: true,
    data: undefined,
    message: "Settlement voided.",
  });
  mockSplitOutingExpenseTotalAction.mockResolvedValue({
    ok: true,
    data: { totalMinor: 100000, memberCount: 2 },
    message: "Total split equally.",
  });
});

describe("MobileMoneyPanel", () => {
  it("shows the current balance, expense list, and expands details only on demand", () => {
    renderPanel();

    expect(screen.getByLabelText("Your balance")).toHaveTextContent(/You get\s*₹500/);
    expect(screen.getByText("Homestay booking")).toBeInTheDocument();
    expect(screen.getByText(/Paid by Aarav/)).toBeInTheDocument();
    expect(screen.getByText("Who pays whom")).toBeInTheDocument();
    const whoPaysRow = within(screen.getByRole("region", { name: "Who pays whom" })).getByRole(
      "listitem",
    );
    expect(whoPaysRow).toHaveTextContent("Maya pays Aarav ₹500");
    expect(screen.getByRole("button", { name: "Settle" })).toBeInTheDocument();
    expect(screen.queryByText("Balances by member")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Details" }));

    expect(screen.getByText("Balances by member")).toBeInTheDocument();
    expect(screen.getByText("Total spend")).toBeInTheDocument();
  });

  it("shows what the current user owes", () => {
    renderPanel({ currentUserId: "u2" });

    expect(screen.getByLabelText("Your balance")).toHaveTextContent(/You owe\s*₹500/);
  });

  it("shows a clear empty state with one action when there are no expenses", () => {
    renderPanel({ data: makeEmptyData() });

    expect(screen.getByText("No expenses yet")).toBeInTheDocument();
    expect(screen.getByLabelText("Your balance")).toHaveTextContent("All settled up");
    expect(screen.getAllByRole("button", { name: /add expense/i })).toHaveLength(1);
  });

  it("adds an expense with only amount and what for, using the defaults", async () => {
    let submitted: FormData | null = null;
    mockRecordExpenseAction.mockImplementation(async (_prev: unknown, formData: FormData) => {
      submitted = formData;
      return { ok: true, data: { expenseId: "new-expense" }, message: "Expense recorded." };
    });

    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /add expense/i }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Add expense");
    expect(screen.getByLabelText(/Amount/)).toHaveAttribute("inputmode", "decimal");
    expect(screen.getByLabelText("What for?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More options" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: "500" } });
    fireEvent.change(screen.getByLabelText("What for?"), { target: { value: "Cab" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockRecordExpenseAction).toHaveBeenCalledTimes(1);
    });

    expect(submitted).not.toBeNull();
    const formData = submitted as unknown as FormData;
    expect(formData.get("outingId")).toBe("11111111-1111-4111-8111-111111111111");
    expect(formData.get("description")).toBe("Cab");
    expect(formData.get("amount")).toBe("500");
    expect(formData.get("currencyCode")).toBe("INR");
    expect(formData.get("category")).toBe("other");
    expect(formData.get("splitMethod")).toBe("equal");
    expect(formData.get("expenseDate")).toBe(new Date().toISOString().slice(0, 10));
    expect(JSON.parse(String(formData.get("payersJson")))).toEqual([
      { userId: "u1", amount: "500" },
    ]);
    expect(JSON.parse(String(formData.get("sharesJson")))).toEqual([
      { userId: "u1", included: true, value: "" },
      { userId: "u2", included: true, value: "" },
    ]);
    expect(mockRefresh).toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("keeps paid by, date, category, split type, split members, and receipt under More options", () => {
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /add expense/i }));

    expect(screen.queryByRole("combobox", { name: "Category" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Split type" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More options" }));

    expect(screen.getByRole("button", { name: "More options" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByLabelText("Date")).toBeVisible();
    expect(screen.getByLabelText("Category")).toBeVisible();
    expect(screen.getByLabelText("Split type")).toBeVisible();
    expect(screen.getByLabelText("Single payer")).toBeVisible();
    expect(screen.getByLabelText("Multiple payers")).toBeVisible();
    expect(screen.getByText("Split between")).toBeVisible();
    expect(screen.getByLabelText("Receipt (optional)")).toBeVisible();
  });

  it("shows an inline error and keeps the sheet open when adding fails", async () => {
    mockRecordExpenseAction.mockResolvedValue({
      ok: false,
      error: "Enter a valid positive amount (up to 2 decimal places).",
    });

    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /add expense/i }));
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("What for?"), { target: { value: "Cab" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Enter a valid positive amount (up to 2 decimal places).",
      );
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("always confirms a settlement with names and amount before recording it", async () => {
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Settle" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Confirm settlement");
    expect(dialog).toHaveTextContent(/Maya\s*pays\s*Aarav/);
    expect(dialog).toHaveTextContent("₹500");
    expect(mockRecordSettlementAction).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Record settlement" }));

    await waitFor(() => {
      expect(mockRecordSettlementAction).toHaveBeenCalledTimes(1);
    });
    expect(mockRecordSettlementAction).toHaveBeenCalledWith(
      expect.objectContaining({
        outingId: "11111111-1111-4111-8111-111111111111",
        fromUserId: "u2",
        toUserId: "u1",
        amountMinor: 50000,
      }),
    );
    expect(mockRefresh).toHaveBeenCalled();
  });

  it("opens a list of the current user's transfers first when there are several", () => {
    const data = makeData({
      summary: {
        totalExpensesMinor: 150000,
        totalSettledMinor: 0,
        perMember: [
          {
            userId: "u1",
            paidMinor: 0,
            shareMinor: 50000,
            netBeforeSettlementsMinor: -50000,
            settledOutMinor: 0,
            settledInMinor: 0,
            balanceMinor: -50000,
          },
          {
            userId: "u2",
            paidMinor: 150000,
            shareMinor: 50000,
            netBeforeSettlementsMinor: 100000,
            settledOutMinor: 0,
            settledInMinor: 0,
            balanceMinor: 100000,
          },
        ],
        suggestedSettlements: [
          { fromUserId: "u2", toUserId: "u1", amountMinor: 50000 },
          { fromUserId: "u1", toUserId: "u2", amountMinor: 100000 },
        ],
      },
    });

    renderPanel({ data });

    fireEvent.click(screen.getByRole("button", { name: "Settle" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Settle up")).toBeInTheDocument();
    expect(mockRecordSettlementAction).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: /Maya → Aarav/ }));
    expect(within(dialog).getByText("Confirm settlement")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("₹500");
    expect(mockRecordSettlementAction).not.toHaveBeenCalled();
  });

  it("offers receipt and delete in the expense menu only when allowed", async () => {
    const { unmount } = renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Expense options for Homestay booking" }));
    const dialog = screen.getByRole("dialog");
    expect(screen.getByRole("link", { name: "View receipt" })).toHaveAttribute(
      "href",
      "https://example.com/receipt.pdf",
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete expense" }));
    await waitFor(() => {
      expect(mockDeleteExpenseAction).toHaveBeenCalledWith(
        "e1",
        "11111111-1111-4111-8111-111111111111",
      );
    });
    unmount();

    const otherUsersData = makeData({
      expenses: [{ ...makeData().expenses[0]!, createdBy: "u2" }],
    });
    renderPanel({ data: otherUsersData, isAdmin: false });
    fireEvent.click(screen.getByRole("button", { name: "Expense options for Homestay booking" }));
    expect(screen.queryByRole("button", { name: "Delete expense" })).not.toBeInTheDocument();
  });

  it("shows everyone the full list with my result first and highlighted", () => {
    const data = makeData({
      split: makeSavedSplit(),
      summary: {
        ...makeData().summary,
        suggestedSettlements: [
          { fromUserId: "u2", toUserId: "u3", amountMinor: 10000 },
          { fromUserId: "u4", toUserId: "u1", amountMinor: 25000 },
          { fromUserId: "u3", toUserId: "u4", amountMinor: 5000 },
        ],
      },
    });

    renderPanel({ data, members: EXTRA_MEMBERS, currentUserId: "u1" });

    const list = screen.getByRole("region", { name: "Who pays whom" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Aman pays Aarav ₹250");
    expect(rows[0]).toHaveAttribute("data-own", "true");
    expect(rows[1]).toHaveTextContent("Maya pays Sara ₹100");
    expect(rows[1]).not.toHaveAttribute("data-own");
    expect(rows[2]).toHaveTextContent("Sara pays Aman ₹50");
  });

  it("subtracts recorded settlements from the who-pays-whom list", () => {
    const summary = calculateOutingBalances({
      memberIds: ["u1", "u2"],
      expenses: [
        {
          id: "e1",
          amountMinor: 100000,
          payers: [{ userId: "u1", amountMinor: 100000 }],
          shares: [
            { userId: "u1", shareAmountMinor: 50000, isIncluded: true },
            { userId: "u2", shareAmountMinor: 50000, isIncluded: true },
          ],
        },
      ],
      settlements: [{ fromUserId: "u2", toUserId: "u1", amountMinor: 20000, status: "settled" }],
    });
    const data = makeData({
      split: makeSavedSplit(),
      summary,
      settlements: [
        {
          id: "s1",
          fromUserId: "u2",
          toUserId: "u1",
          amountMinor: 20000,
          currencyCode: "INR",
          status: "settled",
          notes: null,
          settledAt: "2026-12-24T10:00:00.000Z",
        },
      ],
    });

    renderPanel({ data });

    const list = screen.getByRole("region", { name: "Who pays whom" });
    expect(within(list).getByRole("listitem")).toHaveTextContent("Maya pays Aarav ₹300");
  });

  it("marks an outdated split and disables settling until the owner splits again", () => {
    const data = makeData({ split: makeSavedSplit(), splitOutdated: true });

    renderPanel({ data, isOwner: true });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Total or members changed. Ask the group owner to split again before settling.",
    );
    expect(screen.getByRole("button", { name: "Split again" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Settle" })).toBeDisabled();
    const markSettled = screen.getByRole("button", { name: "Mark settled" });
    expect(markSettled).toBeDisabled();

    fireEvent.click(markSettled);
    expect(mockRecordSettlementAction).not.toHaveBeenCalled();
  });

  it("lets only the owner split the total and refreshes the Money section", async () => {
    const { unmount } = renderPanel({ isOwner: false });
    expect(screen.queryByRole("button", { name: "Split total" })).not.toBeInTheDocument();
    unmount();

    renderPanel({ isOwner: true });
    fireEvent.click(screen.getByRole("button", { name: "Split total" }));

    await waitFor(() => {
      expect(mockSplitOutingExpenseTotalAction).toHaveBeenCalledWith(
        "11111111-1111-4111-8111-111111111111",
      );
    });
    expect(mockRefresh).toHaveBeenCalled();
  });
});
