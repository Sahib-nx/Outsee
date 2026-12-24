import { isGroupAdmin } from "@/features/groups/permissions";
import type { GroupRole, OutingStatus } from "@/types/database";

export function canEditOuting(
  userId: string,
  outingCreatedBy: string | null,
  groupRole: GroupRole | null | undefined,
): boolean {
  if (!groupRole) return false;
  if (isGroupAdmin(groupRole)) return true;
  return Boolean(outingCreatedBy && outingCreatedBy === userId);
}

export function canTransitionOutingStatus(
  currentStatus: OutingStatus,
  nextStatus: OutingStatus,
): boolean {
  if (currentStatus === nextStatus) return false;
  if (currentStatus === "archived") {
    return nextStatus === "planned";
  }
  return true;
}
