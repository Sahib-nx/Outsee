import { getMyPendingInvitations, getUserGroups } from "@/features/groups/queries";
import { getMyOutings } from "@/features/outings/queries";
import { isSupabaseConfigured } from "@/lib/env";

export interface ActivityItem {
  id: string;
  kind: "group_joined" | "outing_created" | "invitation_received";
  title: string;
  subtitle: string;
  href: string;
  timestamp: string;
}

/**
 * Fetches genuine dashboard data in parallel with bounded result limits.
 * Never fabricates statistics or placeholder activity.
 */
export async function getDashboardData() {
  if (!isSupabaseConfigured()) {
    return {
      configured: false,
      upcomingOutings: [],
      recentGroups: [],
      pendingInvitations: [],
      recentActivity: [] as ActivityItem[],
    };
  }

  const [groups, outings, pendingInvitations] = await Promise.all([
    getUserGroups(6),
    getMyOutings({ limit: 8 }),
    getMyPendingInvitations(5),
  ]);

  const upcomingOutings = outings
    .filter((o) => o.status === "planned" || o.status === "confirmed")
    .slice(0, 4);

  // Derive genuine recent activity strictly from real records
  const activity: ActivityItem[] = [
    ...pendingInvitations.map((inv) => ({
      id: `inv-${inv.id}`,
      kind: "invitation_received" as const,
      title: `Invited to ${inv.groupName}`,
      subtitle: `From ${inv.inviterName}`,
      href: "/groups",
      timestamp: inv.createdAt,
    })),
    ...outings.slice(0, 4).map((o) => ({
      id: `out-${o.id}`,
      kind: "outing_created" as const,
      title: o.title,
      subtitle: `${o.groupName} · ${o.status}`,
      href: `/outings/${o.id}`,
      timestamp: o.createdAt,
    })),
    ...groups.slice(0, 4).map((g) => ({
      id: `grp-${g.id}`,
      kind: "group_joined" as const,
      title: `Joined ${g.name}`,
      subtitle: `Role: ${g.role}`,
      href: `/groups/${g.id}`,
      timestamp: g.joinedAt,
    })),
  ]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 6);

  return {
    configured: true,
    upcomingOutings,
    recentGroups: groups,
    pendingInvitations,
    recentActivity: activity,
  };
}
