// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentUser, mockCreateClient, mockRevalidatePath } = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockCreateClient: vi.fn(),
  mockRevalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getCurrentUser: mockGetCurrentUser,
  createClient: mockCreateClient,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

import { updateOutingStopAction } from "@/features/intelligence/actions";
import { buildNominatimUserAgent } from "@/features/intelligence/geocoding";
import { updateOutingStopSchema } from "@/features/intelligence/schemas";

const OUTING_ID = "11111111-1111-4111-8111-111111111111";
const STOP_ID = "22222222-2222-4222-8222-222222222222";
const USER_CREATOR = "33333333-3333-4333-8333-333333333333";
const USER_OTHER = "44444444-4444-4444-8444-444444444444";
const USER_ADMIN = "55555555-5555-4555-8555-555555555555";

function buildMockSupabase(opts: {
  existingRow?: { id: string; created_by: string | null; sort_order: number } | null;
  isAdmin?: boolean;
  updateRow?: Record<string, unknown> | null;
  updateError?: { message: string } | null;
}) {
  const updateFn = vi.fn().mockImplementation(() => ({
    eq: () => ({
      eq: () => ({
        select: () => ({
          maybeSingle: async () => ({
            data: opts.updateRow ?? null,
            error: opts.updateError ?? null,
          }),
        }),
      }),
    }),
  }));

  const rpcFn = vi.fn().mockResolvedValue({ data: opts.isAdmin ?? false, error: null });

  const client = {
    from: vi.fn().mockReturnValue({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: opts.existingRow ?? null,
              error: null,
            }),
          }),
        }),
      }),
      update: updateFn,
    }),
    rpc: rpcFn,
  };

  return { client, updateFn, rpcFn };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("updateOutingStopSchema", () => {
  it("validates a complete edit payload and normalizes blank optional strings", () => {
    const parsed = updateOutingStopSchema.safeParse({
      stopId: STOP_ID,
      outingId: OUTING_ID,
      label: "  New Trailhead  ",
      stopType: "trailhead",
      address: "   ",
      latitude: 32.2432,
      longitude: 76.3213,
      notes: "",
      sortOrder: "2",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.label).toBe("New Trailhead");
      expect(parsed.data.address).toBeNull();
      expect(parsed.data.notes).toBeNull();
      expect(parsed.data.sortOrder).toBe(2);
    }
  });

  it("rejects invalid UUIDs, out-of-range coordinates, null/empty coords, and invalid sortOrder", () => {
    expect(
      updateOutingStopSchema.safeParse({
        stopId: "bad-id",
        outingId: OUTING_ID,
        label: "Stop",
        stopType: "meeting_point",
        latitude: 32,
        longitude: 76,
      }).success,
    ).toBe(false);

    expect(
      updateOutingStopSchema.safeParse({
        stopId: STOP_ID,
        outingId: OUTING_ID,
        label: "Stop",
        stopType: "meeting_point",
        latitude: 95,
        longitude: 76,
      }).success,
    ).toBe(false);

    expect(
      updateOutingStopSchema.safeParse({
        stopId: STOP_ID,
        outingId: OUTING_ID,
        label: "Stop",
        stopType: "meeting_point",
        latitude: "",
        longitude: 76,
      }).success,
    ).toBe(false);

    expect(
      updateOutingStopSchema.safeParse({
        stopId: STOP_ID,
        outingId: OUTING_ID,
        label: "Stop",
        stopType: "meeting_point",
        latitude: 32,
        longitude: 76,
        sortOrder: -1,
      }).success,
    ).toBe(false);
  });
});

describe("updateOutingStopAction authorization", () => {
  const validInput = {
    stopId: STOP_ID,
    outingId: OUTING_ID,
    label: "Updated Stop",
    stopType: "campsite",
    address: "Ridge Camp",
    latitude: 32.251,
    longitude: 76.341,
    notes: "Bring water",
    sortOrder: 1,
  };

  it("rejects unauthenticated requests", async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    const res = await updateOutingStopAction(validInput);
    expect(res.ok).toBe(false);
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it("rejects invalid coordinates before hitting Supabase", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: USER_CREATOR });
    const res = await updateOutingStopAction({ ...validInput, latitude: 120 });
    expect(res.ok).toBe(false);
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it("allows the stop creator to update their own stop", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: USER_CREATOR });
    const { client, updateFn, rpcFn } = buildMockSupabase({
      existingRow: { id: STOP_ID, created_by: USER_CREATOR, sort_order: 0 },
      updateRow: {
        id: STOP_ID,
        label: "Updated Stop",
        stop_type: "campsite",
        address: "Ridge Camp",
        latitude: 32.251,
        longitude: 76.341,
        notes: "Bring water",
        sort_order: 1,
      },
    });
    mockCreateClient.mockResolvedValue(client);

    const res = await updateOutingStopAction(validInput);
    expect(res.ok).toBe(true);
    expect(updateFn).toHaveBeenCalledOnce();
    expect(rpcFn).not.toHaveBeenCalled();
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/outings/${OUTING_ID}`);
  });

  it("blocks another non-admin member from editing someone else's stop", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: USER_OTHER });
    const { client, updateFn, rpcFn } = buildMockSupabase({
      existingRow: { id: STOP_ID, created_by: USER_CREATOR, sort_order: 0 },
      isAdmin: false,
    });
    mockCreateClient.mockResolvedValue(client);

    const res = await updateOutingStopAction(validInput);
    expect(res.ok).toBe(false);
    expect(rpcFn).toHaveBeenCalledWith("is_outing_admin", { p_outing_id: OUTING_ID });
    expect(updateFn).not.toHaveBeenCalled();
  });

  it("allows an outing admin to edit another member's stop", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: USER_ADMIN });
    const { client, updateFn, rpcFn } = buildMockSupabase({
      existingRow: { id: STOP_ID, created_by: USER_CREATOR, sort_order: 0 },
      isAdmin: true,
      updateRow: {
        id: STOP_ID,
        label: "Updated Stop",
        stop_type: "campsite",
        address: "Ridge Camp",
        latitude: 32.251,
        longitude: 76.341,
        notes: "Bring water",
        sort_order: 1,
      },
    });
    mockCreateClient.mockResolvedValue(client);

    const res = await updateOutingStopAction(validInput);
    expect(res.ok).toBe(true);
    expect(rpcFn).toHaveBeenCalledWith("is_outing_admin", { p_outing_id: OUTING_ID });
    expect(updateFn).toHaveBeenCalledOnce();
  });

  it("returns a clean error when the stop does not exist or is inaccessible", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: USER_OTHER });
    const { client, updateFn } = buildMockSupabase({ existingRow: null });
    mockCreateClient.mockResolvedValue(client);

    const res = await updateOutingStopAction(validInput);
    expect(res.ok).toBe(false);
    expect(updateFn).not.toHaveBeenCalled();
  });
});

describe("buildNominatimUserAgent", () => {
  it("never invents an operator email or domain when unconfigured", () => {
    expect(buildNominatimUserAgent({})).toBe("OutseeApp/1.0");
  });

  it("uses NOMINATIM_CONTACT or explicit NOMINATIM_USER_AGENT when provided", () => {
    expect(buildNominatimUserAgent({ NOMINATIM_CONTACT: "ops@example.com" })).toBe(
      "OutseeApp/1.0 (ops@example.com)",
    );
    expect(
      buildNominatimUserAgent({
        NOMINATIM_USER_AGENT: "CustomAgent/2.0 (team@example.org)",
        NOMINATIM_CONTACT: "ignored@example.com",
      }),
    ).toBe("CustomAgent/2.0 (team@example.org)");
  });
});
