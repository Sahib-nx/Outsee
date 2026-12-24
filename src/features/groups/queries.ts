import { cache } from "react";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { GroupRole, GroupVisibility, InvitationStatus } from "@/types/database";

export interface UserGroupSummary {
  id: string;
  name: string;
  emoji?: string | null;
  slug: string;
  description: string | null;
  visibility: GroupVisibility;
  role: GroupRole;
  joinedAt: string;
  createdAt: string;
}

export interface PendingInvitationItem {
  id: string;
  groupId: string;
  groupName: string;
  groupVisibility: GroupVisibility;
  role: GroupRole;
  message: string | null;
  inviterName: string;
  expiresAt: string;
  createdAt: string;
}

export interface GroupMemberItem {
  id: string;
  userId: string;
  role: GroupRole;
  joinedAt: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface GroupDetail {
  id: string;
  name: string;
  emoji?: string | null;
  slug: string;
  description: string | null;
  visibility: GroupVisibility;
  createdAt: string;
  myRole: GroupRole;
  members: GroupMemberItem[];
  pendingInvites: {
    id: string;
    role: GroupRole;
    status: InvitationStatus;
    invitedUserName: string;
    expiresAt: string;
    createdAt: string;
  }[];
  recentInvites: {
    id: string;
    role: GroupRole;
    status: InvitationStatus;
    invitedUserName: string;
    expiresAt: string;
    createdAt: string;
  }[];
}

export async function getUserGroups(limit = 30): Promise<UserGroupSummary[]> {
  if (!isSupabaseConfigured()) return [];
  const user = await getCurrentUser();
  if (!user) return [];

  const supabase = await createClient();
  let res = await supabase
    .from("group_members")
    .select(
      "role, joined_at, groups!inner(id, name, emoji, slug, description, visibility, created_at, archived_at)",
    )
    .eq("user_id", user.id)
    .is("groups.archived_at", null)
    .order("joined_at", { ascending: false })
    .limit(limit);

  // Backward-compatible fallback before migration 000008 is applied
  if (res.error?.code === "42703") {
    res = (await supabase
      .from("group_members")
      .select(
        "role, joined_at, groups!inner(id, name, slug, description, visibility, created_at, archived_at)",
      )
      .eq("user_id", user.id)
      .is("groups.archived_at", null)
      .order("joined_at", { ascending: false })
      .limit(limit)) as typeof res;
  }

  const { data, error } = res;
  if (error || !data) return [];

  return data.map((row) => {
    const group = row.groups as unknown as {
      id: string;
      name: string;
      emoji?: string | null;
      slug: string;
      description: string | null;
      visibility: GroupVisibility;
      created_at: string;
    };
    return {
      id: group.id,
      name: group.name,
      emoji: group.emoji ?? null,
      slug: group.slug,
      description: group.description,
      visibility: group.visibility,
      role: row.role,
      joinedAt: row.joined_at,
      createdAt: group.created_at,
    };
  });
}

export async function getMyPendingInvitations(limit = 20): Promise<PendingInvitationItem[]> {
  if (!isSupabaseConfigured()) return [];
  const user = await getCurrentUser();
  if (!user) return [];

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("group_invitations")
    .select(
      "id, group_id, role, message, expires_at, created_at, groups(name, visibility), inviter:profiles!group_invitations_invited_by_fkey(display_name)",
    )
    .eq("invited_user_id", user.id)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error || !data) return [];

  return data.map((row) => {
    const group = row.groups as unknown as { name: string; visibility: GroupVisibility } | null;
    const inviter = row.inviter as unknown as { display_name: string } | null;
    return {
      id: row.id,
      groupId: row.group_id,
      groupName: group?.name ?? "Group",
      groupVisibility: group?.visibility ?? "private",
      role: row.role,
      message: row.message,
      inviterName: inviter?.display_name ?? "A group admin",
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    };
  });
}

export const getGroupDetail = cache(async (groupId: string): Promise<GroupDetail | null> => {
  if (!isSupabaseConfigured() || !isValidUuid(groupId)) return null;
  const user = await getCurrentUser();
  if (!user) return null;

  const supabase = await createClient();

  // Parallel independent reads for minimal TTFB
  const [initialGroupResult, membersResult] = await Promise.all([
    supabase
      .from("groups")
      .select("id, name, emoji, slug, description, visibility, created_at")
      .eq("id", groupId)
      .maybeSingle(),
    supabase
      .from("group_members")
      .select("id, user_id, role, joined_at, profiles(display_name, avatar_url)")
      .eq("group_id", groupId)
      .order("joined_at", { ascending: true }),
  ]);

  let groupResult = initialGroupResult;
  if (initialGroupResult.error?.code === "42703") {
    groupResult = (await supabase
      .from("groups")
      .select("id, name, slug, description, visibility, created_at")
      .eq("id", groupId)
      .maybeSingle()) as typeof initialGroupResult;
  }

  if (groupResult.error || !groupResult.data || membersResult.error || !membersResult.data) {
    return null;
  }

  const members: GroupMemberItem[] = membersResult.data.map((row) => {
    const profile = row.profiles as unknown as {
      display_name: string;
      avatar_url: string | null;
    } | null;
    return {
      id: row.id,
      userId: row.user_id,
      role: row.role,
      joinedAt: row.joined_at,
      displayName: profile?.display_name ?? "Explorer",
      avatarUrl: profile?.avatar_url ?? null,
    };
  });

  const myMembership = members.find((m) => m.userId === user.id);
  if (!myMembership) {
    return null;
  }

  let pendingInvites: GroupDetail["pendingInvites"] = [];
  let recentInvites: GroupDetail["recentInvites"] = [];
  if (myMembership.role === "owner" || myMembership.role === "admin") {
    const { data: invites } = await supabase
      .from("group_invitations")
      .select(
        "id, role, status, expires_at, created_at, invitee:profiles!group_invitations_invited_user_id_fkey(display_name)",
      )
      .eq("group_id", groupId)
      .order("created_at", { ascending: false })
      .limit(30);

    if (invites) {
      const nowMs = Date.now();
      const mapped = invites.map((inv) => {
        const invitee = inv.invitee as unknown as { display_name: string } | null;
        const rawStatus = inv.status;
        const effectiveStatus: InvitationStatus =
          rawStatus === "pending" && new Date(inv.expires_at).getTime() <= nowMs
            ? "expired"
            : rawStatus;
        return {
          id: inv.id,
          role: inv.role,
          status: effectiveStatus,
          invitedUserName: invitee?.display_name ?? "Invited user",
          expiresAt: inv.expires_at,
          createdAt: inv.created_at,
        };
      });
      pendingInvites = mapped.filter((inv) => inv.status === "pending");
      recentInvites = mapped.filter((inv) => inv.status !== "pending").slice(0, 10);
    }
  }

  return {
    id: groupResult.data.id,
    name: groupResult.data.name,
    emoji: groupResult.data.emoji ?? null,
    slug: groupResult.data.slug,
    description: groupResult.data.description,
    visibility: groupResult.data.visibility,
    createdAt: groupResult.data.created_at,
    myRole: myMembership.role,
    members,
    pendingInvites,
    recentInvites,
  };
});
