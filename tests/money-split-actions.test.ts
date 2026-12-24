import { beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentUserMock = vi.fn();
const rpcMock = vi.fn();
const fromMock = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getCurrentUser: () => getCurrentUserMock(),
  createClient: async () => ({
    rpc: rpcMock,
    from: fromMock,
    storage: {
      from: () => ({
        upload: vi.fn(),
      }),
    },
  }),
}));

import { recordMyExpenseAction, splitOutingExpenseTotalAction } from "@/features/expenses/actions";

const OUTING_ID = "550e8400-e29b-41d4-a716-446655440010";

function setupMoneyQueries() {
  fromMock.mockImplementation((table: string) => {
    if (table === "outings") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { group_id: "group-1", currency_code: "INR" },
              error: null,
            }),
          }),
        }),
      };
    }
    if (table === "group_members") {
      return {
        select: () => ({
          eq: async () => ({
            data: [{ user_id: "u3" }, { user_id: "u1" }, { user_id: "u2" }],
            error: null,
          }),
        }),
      };
    }
    if (table === "outing_expenses") {
      return {
        select: () => ({
          eq: async () => ({
            data: [{ amount_minor: 10000, currency_code: "INR" }],
            error: null,
          }),
        }),
      };
    }
    throw new Error(`Unexpected table: ${table}`);
  });
}

describe("Money server actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupMoneyQueries();
    getCurrentUserMock.mockResolvedValue({ id: "u1" });
  });

  it("splits the outing total with deterministic exact equal shares", async () => {
    rpcMock.mockResolvedValue({ data: OUTING_ID, error: null });

    const res = await splitOutingExpenseTotalAction(OUTING_ID);

    expect(res).toEqual({
      ok: true,
      data: { totalMinor: 10000, memberCount: 3 },
      message: "Total split equally.",
    });
    expect(rpcMock).toHaveBeenCalledWith("save_outing_expense_split", {
      p_outing_id: OUTING_ID,
      p_total_minor: 10000,
      p_shares: [
        { user_id: "u1", share_amount_minor: 3334 },
        { user_id: "u2", share_amount_minor: 3333 },
        { user_id: "u3", share_amount_minor: 3333 },
      ],
      p_currency_code: "INR",
    });
  });

  it("returns an error when the database rejects a non-owner split", async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "Only the group owner can split the total." },
    });

    const res = await splitOutingExpenseTotalAction(OUTING_ID);

    expect(res.ok).toBe(false);
  });

  it("always records the logged-in member as the payer when adding an expense", async () => {
    getCurrentUserMock.mockResolvedValue({ id: "member-self" });
    rpcMock.mockResolvedValue({ data: "expense-1", error: null });
    const formData = new FormData();
    formData.set("outingId", OUTING_ID);
    formData.set("description", "Tea stop");
    formData.set("amount", "100");

    const res = await recordMyExpenseAction(formData);

    expect(res.ok).toBe(true);
    const [fnName, args] = rpcMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(fnName).toBe("record_outing_expense");
    expect(args.p_payers).toEqual([{ user_id: "member-self", amount_minor: 10000 }]);
    expect(args.p_shares).toEqual([
      { user_id: "u1", share_amount_minor: 3334, percentage: null, is_included: true },
      { user_id: "u2", share_amount_minor: 3333, percentage: null, is_included: true },
      { user_id: "u3", share_amount_minor: 3333, percentage: null, is_included: true },
    ]);
  });
});
