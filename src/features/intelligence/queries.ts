import { isSupabaseConfigured } from "@/lib/env";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { OutingStopType } from "@/types/database";

export interface OutingStopView {
  id: string;
  outingId: string;
  label: string;
  stopType: OutingStopType;
  address: string | null;
  latitude: number;
  longitude: number;
  sortOrder: number;
  notes: string | null;
  createdBy: string | null;
}

export async function getOutingStops(outingId: string): Promise<OutingStopView[]> {
  if (!isSupabaseConfigured() || !isValidUuid(outingId)) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_stops")
    .select(
      "id, outing_id, label, stop_type, address, latitude, longitude, sort_order, notes, created_by",
    )
    .eq("outing_id", outingId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(20);

  if (error || !data) return [];
  return data.map((row) => ({
    id: row.id,
    outingId: row.outing_id,
    label: row.label,
    stopType: row.stop_type,
    address: row.address,
    latitude: row.latitude,
    longitude: row.longitude,
    sortOrder: row.sort_order,
    notes: row.notes,
    createdBy: row.created_by,
  }));
}

export async function getDismissedInsightKeys(outingId: string): Promise<string[]> {
  if (!isSupabaseConfigured() || !isValidUuid(outingId)) return [];
  const user = await getCurrentUser();
  if (!user) return [];

  const supabase = await createClient();
  const { data } = await supabase
    .from("outing_insight_dismissals")
    .select("insight_key")
    .eq("outing_id", outingId)
    .eq("user_id", user.id)
    .limit(50);

  return (data ?? []).map((r) => r.insight_key);
}
