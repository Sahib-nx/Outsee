import { isSupabaseConfigured } from "@/lib/env";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type {
  GroupRole,
  OutingActivityType,
  OutingRsvpStatus,
  OutingStatus,
} from "@/types/database";

export interface OutingListItem {
  id: string;
  groupId: string;
  groupName: string;
  title: string;
  description: string | null;
  activityType: OutingActivityType;
  status: OutingStatus;
  proposedDate: string | null;
  endDate: string | null;
  destinationName: string | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  createdAt: string;
}

export interface OutingDetail extends OutingListItem {
  createdBy: string | null;
  cancelledAt: string | null;
  archivedAt: string | null;
  updatedAt: string;
  myGroupRole: GroupRole;
  myRsvp: OutingRsvpStatus | null;
  participants: {
    id: string;
    userId: string;
    displayName: string;
    avatarUrl: string | null;
    rsvpStatus: OutingRsvpStatus;
    role: "organizer" | "participant";
  }[];
}

export async function getMyOutings(options?: {
  groupId?: string;
  includeArchived?: boolean;
  limit?: number;
}): Promise<OutingListItem[]> {
  if (!isSupabaseConfigured()) return [];
  const user = await getCurrentUser();
  if (!user) return [];

  const supabase = await createClient();
  let query = supabase
    .from("outings")
    .select(
      "id, group_id, title, description, activity_type, status, proposed_date, end_date, destination_name, created_at, groups!inner(name)",
    )
    .order("proposed_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(options?.limit ?? 30);

  if (options?.groupId && isValidUuid(options.groupId)) {
    query = query.eq("group_id", options.groupId);
  }

  if (!options?.includeArchived) {
    query = query.neq("status", "archived");
  }

  const { data, error } = await query;
  if (error || !data) return [];

  return data.map((row) => {
    const group = row.groups as unknown as { name: string };
    return {
      id: row.id,
      groupId: row.group_id,
      groupName: group?.name ?? "Group",
      title: row.title,
      description: row.description,
      activityType: row.activity_type,
      status: row.status,
      proposedDate: row.proposed_date,
      endDate: row.end_date,
      destinationName: row.destination_name,
      createdAt: row.created_at,
    };
  });
}

export async function getOutingDetail(outingId: string): Promise<OutingDetail | null> {
  if (!isSupabaseConfigured() || !isValidUuid(outingId)) return null;
  const user = await getCurrentUser();
  if (!user) return null;

  const supabase = await createClient();
  // Fetch outing, group name, caller's group membership role, and participants in ONE parallel round-trip
  const [initialOutingResult, participantsResult] = await Promise.all([
    supabase
      .from("outings")
      .select(
        "id, group_id, created_by, title, description, activity_type, status, proposed_date, end_date, destination_name, destination_lat, destination_lng, cancelled_at, archived_at, created_at, updated_at, groups!inner(name, group_members!inner(role, user_id))",
      )
      .eq("id", outingId)
      .eq("groups.group_members.user_id", user.id)
      .maybeSingle(),
    supabase
      .from("outing_members")
      .select("id, user_id, rsvp_status, role, profiles(display_name, avatar_url)")
      .eq("outing_id", outingId)
      .order("created_at", { ascending: true }),
  ]);

  type JoinedGroup = { name: string; group_members?: { role: GroupRole; user_id: string }[] };
  type OutingRow = {
    id: string;
    group_id: string;
    created_by: string | null;
    title: string;
    description: string | null;
    activity_type: OutingActivityType;
    status: OutingStatus;
    proposed_date: string | null;
    end_date: string | null;
    destination_name: string | null;
    destination_lat?: number | null;
    destination_lng?: number | null;
    cancelled_at: string | null;
    archived_at: string | null;
    created_at: string;
    updated_at: string;
    groups: JoinedGroup;
  };

  let outingRow: OutingRow | null = initialOutingResult.data as unknown as OutingRow | null;
  let outingErr = initialOutingResult.error;

  // Preserve Phase 1-5 outing detail pages if migration 000007 is not yet applied
  if (outingErr?.code === "42703") {
    const legacy = await supabase
      .from("outings")
      .select(
        "id, group_id, created_by, title, description, activity_type, status, proposed_date, end_date, destination_name, cancelled_at, archived_at, created_at, updated_at, groups!inner(name, group_members!inner(role, user_id))",
      )
      .eq("id", outingId)
      .eq("groups.group_members.user_id", user.id)
      .maybeSingle();
    outingRow = legacy.data as unknown as OutingRow | null;
    outingErr = legacy.error;
  }

  if (outingErr || !outingRow) return null;

  const outing = outingRow;
  let myGroupRole: GroupRole | null =
    outing.groups?.group_members?.find((m) => m.user_id === user.id)?.role ?? null;

  // Defensive fallback if nested filter ever returns empty despite RLS access
  if (!myGroupRole) {
    const { data: membership } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", outing.group_id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!membership) return null;
    myGroupRole = membership.role;
  }

  const participants = (participantsResult.data ?? []).map((row) => {
    const profile = row.profiles as unknown as {
      display_name: string;
      avatar_url: string | null;
    } | null;
    return {
      id: row.id,
      userId: row.user_id,
      displayName: profile?.display_name ?? "Explorer",
      avatarUrl: profile?.avatar_url ?? null,
      rsvpStatus: row.rsvp_status,
      role: row.role,
    };
  });

  const myParticipant = participants.find((p) => p.userId === user.id);

  return {
    id: outing.id,
    groupId: outing.group_id,
    groupName: outing.groups?.name ?? "Group",
    createdBy: outing.created_by,
    title: outing.title,
    description: outing.description,
    activityType: outing.activity_type,
    status: outing.status,
    proposedDate: outing.proposed_date,
    endDate: outing.end_date,
    destinationName: outing.destination_name,
    destinationLat: outing.destination_lat ?? null,
    destinationLng: outing.destination_lng ?? null,
    cancelledAt: outing.cancelled_at,
    archivedAt: outing.archived_at,
    createdAt: outing.created_at,
    updatedAt: outing.updated_at,
    myGroupRole,
    myRsvp: myParticipant?.rsvpStatus ?? null,
    participants,
  };
}
