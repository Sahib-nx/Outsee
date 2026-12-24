import { beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentUserMock = vi.fn();
const maybeSingleMock = vi.fn();
const rpcMock = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

vi.mock("next/server", () => ({
  after: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getCurrentUser: () => getCurrentUserMock(),
  createClient: async () => ({
    rpc: rpcMock,
    from: () => ({
      update: () => ({
        eq: () => ({
          select: () => ({
            maybeSingle: maybeSingleMock,
          }),
          eq: () => ({
            select: () => ({
              maybeSingle: maybeSingleMock,
            }),
          }),
        }),
      }),
    }),
  }),
}));

import {
  createGroupAction,
  inviteMemberAction,
  updateGroupAction,
} from "@/features/groups/actions";
import { changeOutingStatusAction, updateOutingAction } from "@/features/outings/actions";

const VALID_ID = "550e8400-e29b-41d4-a716-446655440000";

describe("Server Action authorization guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthenticated callers across group and outing actions", async () => {
    getCurrentUserMock.mockResolvedValue(null);

    const groupRes = await createGroupAction(null, new FormData());
    expect(groupRes.ok).toBe(false);

    const inviteRes = await inviteMemberAction(null, new FormData());
    expect(inviteRes.ok).toBe(false);

    const statusRes = await changeOutingStatusAction(VALID_ID, "cancelled");
    expect(statusRes.ok).toBe(false);
  });

  it("returns explicit failure when an RLS-filtered group update affects zero rows", async () => {
    getCurrentUserMock.mockResolvedValue({ id: "user-member" });
    maybeSingleMock.mockResolvedValue({ data: null, error: null });

    const formData = new FormData();
    formData.set("groupId", VALID_ID);
    formData.set("name", "Hijacked Name");
    formData.set("description", "");
    formData.set("visibility", "private");

    const res = await updateGroupAction(null, formData);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("permission");
    }
  });

  it("returns explicit failure when an RLS-filtered outing update affects zero rows", async () => {
    getCurrentUserMock.mockResolvedValue({ id: "user-other" });
    maybeSingleMock.mockResolvedValue({ data: null, error: null });

    const formData = new FormData();
    formData.set("outingId", VALID_ID);
    formData.set("title", "Unauthorized Edit");
    formData.set("description", "");
    formData.set("activityType", "trekking");
    formData.set("proposedDate", "");
    formData.set("endDate", "");
    formData.set("destinationName", "");

    const res = await updateOutingAction(null, formData);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("permission");
    }
  });

  it("passes valid invitations through the anti-enumeration RPC", async () => {
    getCurrentUserMock.mockResolvedValue({ id: "user-admin" });
    rpcMock.mockResolvedValue({
      data: {
        status: "processed",
        message: "If a registered Outsee account uses that email, an invitation has been sent.",
      },
      error: null,
    });

    const formData = new FormData();
    formData.set("groupId", VALID_ID);
    formData.set("email", "friend@outsee.app");
    formData.set("role", "member");
    formData.set("message", "Come hike!");

    const res = await inviteMemberAction(null, formData);
    expect(res.ok).toBe(true);
    expect(rpcMock).toHaveBeenCalledWith("invite_user_by_email", {
      p_group_id: VALID_ID,
      p_email: "friend@outsee.app",
      p_role: "member",
      p_message: "Come hike!",
    });
  });
});
