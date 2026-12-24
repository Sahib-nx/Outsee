import type { GroupRole } from "@/types/database";

export function isGroupAdmin(role: GroupRole | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

export function isGroupOwner(role: GroupRole | null | undefined): boolean {
  return role === "owner";
}

export function canInviteMembers(role: GroupRole | null | undefined): boolean {
  return isGroupAdmin(role);
}

export function canManageGroupSettings(role: GroupRole | null | undefined): boolean {
  return isGroupAdmin(role);
}

export function canDeleteGroup(role: GroupRole | null | undefined): boolean {
  return isGroupOwner(role);
}

export function canChangeMemberRole(
  callerRole: GroupRole | null | undefined,
  targetRole: GroupRole,
  ownerCount: number,
  newRole: GroupRole,
): boolean {
  if (callerRole !== "owner") return false;
  if (targetRole === "owner" && newRole !== "owner" && ownerCount <= 1) {
    return false;
  }
  return true;
}

export function canLeaveGroup(
  callerRole: GroupRole | null | undefined,
  ownerCount: number,
  memberCount: number,
): { allowed: boolean; reason?: string } {
  if (!callerRole) {
    return { allowed: false, reason: "You are not a member of this group." };
  }
  if (callerRole === "owner" && ownerCount <= 1 && memberCount > 1) {
    return {
      allowed: false,
      reason: "Promote another member to Owner before leaving this group.",
    };
  }
  return { allowed: true };
}
