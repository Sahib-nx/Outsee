import { describe, expect, it } from "vitest";
import {
  canChangeMemberRole,
  canDeleteGroup,
  canInviteMembers,
  canLeaveGroup,
  canManageGroupSettings,
} from "@/features/groups/permissions";
import {
  createGroupSchema,
  inviteMemberSchema,
  respondInvitationSchema,
  updateMemberRoleSchema,
} from "@/features/groups/schemas";

const GROUP_ID = "550e8400-e29b-41d4-a716-446655440000";
const USER_ID = "550e8400-e29b-41d4-a716-446655440001";

describe("Group schemas & authorization", () => {
  it("validates group creation for both private and public visibility", () => {
    expect(
      createGroupSchema.safeParse({
        name: "Ridge Walkers",
        description: "Weekend hikes",
        visibility: "private",
      }).success,
    ).toBe(true);

    expect(
      createGroupSchema.safeParse({
        name: "Open Trail Club",
        description: "",
        visibility: "public",
      }).success,
    ).toBe(true);

    expect(
      createGroupSchema.safeParse({ name: "X", description: "", visibility: "private" }).success,
    ).toBe(false);
  });

  it("blocks inviting someone directly as owner", () => {
    const res = inviteMemberSchema.safeParse({
      groupId: GROUP_ID,
      email: "friend@example.com",
      role: "owner",
      message: "",
    });
    expect(res.success).toBe(false);
  });

  it("allows valid member/admin invitations and responses", () => {
    expect(
      inviteMemberSchema.safeParse({
        groupId: GROUP_ID,
        email: "friend@example.com",
        role: "member",
        message: "Join us!",
      }).success,
    ).toBe(true);

    expect(
      respondInvitationSchema.safeParse({ invitationId: GROUP_ID, accept: true }).success,
    ).toBe(true);
    expect(
      updateMemberRoleSchema.safeParse({ groupId: GROUP_ID, targetUserId: USER_ID, role: "admin" })
        .success,
    ).toBe(true);
  });

  it("enforces owner/admin/member permissions accurately", () => {
    expect(canInviteMembers("owner")).toBe(true);
    expect(canInviteMembers("admin")).toBe(true);
    expect(canInviteMembers("member")).toBe(false);

    expect(canManageGroupSettings("owner")).toBe(true);
    expect(canManageGroupSettings("admin")).toBe(true);
    expect(canManageGroupSettings("member")).toBe(false);

    expect(canDeleteGroup("owner")).toBe(true);
    expect(canDeleteGroup("admin")).toBe(false);
    expect(canDeleteGroup("member")).toBe(false);
  });

  it("prevents leaving a group or demoting when caller is the sole owner with other members", () => {
    expect(canLeaveGroup("owner", 1, 3).allowed).toBe(false);
    expect(canLeaveGroup("owner", 2, 3).allowed).toBe(true);
    expect(canLeaveGroup("owner", 1, 1).allowed).toBe(true);
    expect(canLeaveGroup("member", 1, 3).allowed).toBe(true);
    expect(canLeaveGroup(null, 1, 3).allowed).toBe(false);

    expect(canChangeMemberRole("admin", "member", 1, "admin")).toBe(false);
    expect(canChangeMemberRole("owner", "owner", 1, "admin")).toBe(false);
    expect(canChangeMemberRole("owner", "owner", 2, "admin")).toBe(true);
    expect(canChangeMemberRole("owner", "member", 1, "admin")).toBe(true);
  });
});
