import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";

const { channelOnCalls, channelCallbacks, mockChannel, removeChannelMock } = vi.hoisted(() => {
  const calls: { type: string; config: Record<string, unknown> }[] = [];
  const callbacks: ((payload: unknown) => void)[] = [];
  const ch = {
    on: vi.fn((type: string, config: Record<string, unknown>, cb: (payload: unknown) => void) => {
      calls.push({ type, config });
      callbacks.push(cb);
      return ch;
    }),
    subscribe: vi.fn(() => ch),
  };
  return {
    channelOnCalls: calls,
    channelCallbacks: callbacks,
    mockChannel: ch,
    removeChannelMock: vi.fn(),
  };
});

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    channel: () => mockChannel,
    removeChannel: removeChannelMock,
  }),
}));

import { useMoneyRealtime } from "@/features/expenses/use-money-realtime";

const OUTING_ID = "11111111-1111-4111-8111-111111111111";
const GROUP_ID = "22222222-2222-4222-8222-222222222222";

function Probe({ onChange, groupId = GROUP_ID }: { onChange: () => void; groupId?: string }) {
  useMoneyRealtime({ outingId: OUTING_ID, groupId, onChange });
  return null;
}

describe("useMoneyRealtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    channelOnCalls.length = 0;
    channelCallbacks.length = 0;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("filters outing inserts/updates and subscribes to all deletes without a filter", () => {
    const view = render(<Probe onChange={vi.fn()} />);

    for (const table of [
      "outing_expenses",
      "outing_expense_payers",
      "outing_expense_shares",
      "outing_settlements",
      "outing_expense_splits",
    ]) {
      const filters = channelOnCalls
        .filter((call) => call.config.table === table)
        .map((call) => ({ event: call.config.event, filter: call.config.filter }));

      expect(filters).toContainEqual({
        event: "INSERT",
        filter: `outing_id=eq.${OUTING_ID}`,
      });
      expect(filters).toContainEqual({
        event: "UPDATE",
        filter: `outing_id=eq.${OUTING_ID}`,
      });
      expect(filters).toContainEqual({ event: "DELETE", filter: undefined });
    }

    view.unmount();
  });

  it("handles a member leaving via an unfiltered group_members DELETE and refetches", () => {
    const onChange = vi.fn();
    const view = render(<Probe onChange={onChange} />);

    const groupDeleteIndex = channelOnCalls.findIndex(
      (call) => call.config.table === "group_members" && call.config.event === "DELETE",
    );
    expect(groupDeleteIndex).toBeGreaterThan(-1);
    expect(channelOnCalls[groupDeleteIndex]!.config.filter).toBeUndefined();

    const groupInsert = channelOnCalls.find(
      (call) => call.config.table === "group_members" && call.config.event === "INSERT",
    );
    expect(groupInsert?.config.filter).toBe(`group_id=eq.${GROUP_ID}`);

    act(() => {
      channelCallbacks[groupDeleteIndex]!({});
    });
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onChange).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(removeChannelMock).toHaveBeenCalledWith(mockChannel);
  });
});
