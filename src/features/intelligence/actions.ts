"use server";

import { revalidatePath } from "next/cache";
import {
  approveInsightSchema,
  createOutingStopSchema,
  saveDestinationCoordsSchema,
  updateOutingStopSchema,
} from "@/features/intelligence/schemas";
import { toSafeErrorMessage } from "@/lib/errors";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { ActionResult } from "@/types/result";

export async function saveDestinationCoordsAction(input: {
  outingId: string;
  destinationName: string;
  latitude: number;
  longitude: number;
}): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = saveDestinationCoordsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid coordinates." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outings")
    .update({
      destination_name: parsed.data.destinationName,
      destination_lat: parsed.data.latitude,
      destination_lng: parsed.data.longitude,
    })
    .eq("id", parsed.data.outingId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return {
      ok: false,
      error: toSafeErrorMessage(
        error,
        "Only the outing creator or a group admin can update the destination coordinates.",
      ),
    };
  }

  revalidatePath(`/outings/${parsed.data.outingId}`);
  return { ok: true, data: undefined, message: "Destination location saved." };
}

export async function addOutingStopAction(input: {
  outingId: string;
  label: string;
  stopType: string;
  address?: string;
  latitude: number;
  longitude: number;
  notes?: string;
}): Promise<ActionResult<{ id: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = createOutingStopSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid stop details." };
  }

  const supabase = await createClient();
  const { count } = await supabase
    .from("outing_stops")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", parsed.data.outingId);

  const { data, error } = await supabase
    .from("outing_stops")
    .insert({
      outing_id: parsed.data.outingId,
      label: parsed.data.label,
      stop_type: parsed.data.stopType,
      address: parsed.data.address ?? null,
      latitude: parsed.data.latitude,
      longitude: parsed.data.longitude,
      sort_order: count ?? 0,
      notes: parsed.data.notes ?? null,
      created_by: user.id,
    })
    .select("id")
    .single();

  if (error || !data) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not add stop.") };
  }

  revalidatePath(`/outings/${parsed.data.outingId}`);
  return { ok: true, data: { id: data.id }, message: "Stop added." };
}

export async function updateOutingStopAction(input: {
  stopId: string;
  outingId: string;
  label: string;
  stopType: string;
  address?: string | null;
  latitude: number;
  longitude: number;
  notes?: string | null;
  sortOrder?: number;
}): Promise<
  ActionResult<{
    id: string;
    label: string;
    stopType: string;
    address: string | null;
    latitude: number;
    longitude: number;
    notes: string | null;
    sortOrder: number;
  }>
> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = updateOutingStopSchema.safeParse({
    ...input,
    address: input.address ?? undefined,
    notes: input.notes ?? undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid stop details." };
  }

  const supabase = await createClient();

  // Verify membership/ownership/admin authorization explicitly before updating
  const { data: existing, error: fetchError } = await supabase
    .from("outing_stops")
    .select("id, created_by, sort_order")
    .eq("id", parsed.data.stopId)
    .eq("outing_id", parsed.data.outingId)
    .maybeSingle();

  if (fetchError || !existing) {
    return { ok: false, error: "Stop not found or you do not have access to this outing." };
  }

  const isCreator = existing.created_by === user.id;
  if (!isCreator) {
    const { data: isAdmin } = await supabase.rpc("is_outing_admin", {
      p_outing_id: parsed.data.outingId,
    });
    if (!isAdmin) {
      return {
        ok: false,
        error: "Only the stop creator or an outing admin can edit this stop.",
      };
    }
  }

  const nextSortOrder = parsed.data.sortOrder ?? existing.sort_order;
  const { data, error } = await supabase
    .from("outing_stops")
    .update({
      label: parsed.data.label,
      stop_type: parsed.data.stopType,
      address: parsed.data.address ?? null,
      latitude: parsed.data.latitude,
      longitude: parsed.data.longitude,
      notes: parsed.data.notes ?? null,
      sort_order: nextSortOrder,
    })
    .eq("id", parsed.data.stopId)
    .eq("outing_id", parsed.data.outingId)
    .select("id, label, stop_type, address, latitude, longitude, notes, sort_order")
    .maybeSingle();

  if (error || !data) {
    return {
      ok: false,
      error: toSafeErrorMessage(
        error,
        "Only the stop creator or an outing admin can edit this stop.",
      ),
    };
  }

  revalidatePath(`/outings/${parsed.data.outingId}`);
  return {
    ok: true,
    data: {
      id: data.id,
      label: data.label,
      stopType: data.stop_type,
      address: data.address,
      latitude: data.latitude,
      longitude: data.longitude,
      notes: data.notes,
      sortOrder: data.sort_order,
    },
    message: "Stop updated.",
  };
}

export async function deleteOutingStopAction(
  stopId: string,
  outingId: string,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(stopId) || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_stops")
    .delete()
    .eq("id", stopId)
    .eq("outing_id", outingId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, error: "Only the creator or an outing admin can remove this stop." };
  }

  revalidatePath(`/outings/${outingId}`);
  return { ok: true, data: undefined, message: "Stop removed." };
}

export async function dismissInsightAction(
  outingId: string,
  insightKey: string,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(outingId) || !insightKey.trim()) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("outing_insight_dismissals").upsert(
    {
      outing_id: outingId,
      user_id: user.id,
      insight_key: insightKey.trim().slice(0, 80),
    },
    { onConflict: "outing_id,user_id,insight_key", ignoreDuplicates: true },
  );

  if (error) return { ok: false, error: toSafeErrorMessage(error, "Could not dismiss insight.") };
  revalidatePath(`/outings/${outingId}`);
  return { ok: true, data: undefined };
}

export async function restoreInsightsAction(outingId: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(outingId)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  await supabase
    .from("outing_insight_dismissals")
    .delete()
    .eq("outing_id", outingId)
    .eq("user_id", user.id);

  revalidatePath(`/outings/${outingId}`);
  return { ok: true, data: undefined };
}

/**
 * Explicitly approved addition of a deterministic preparation insight to Phase 3 tables.
 * Enforces duplicate prevention and never executes automatically.
 */
export async function approveInsightToListAction(input: {
  outingId: string;
  targetType: "checklist_item" | "equipment_item";
  title: string;
  category?: "essentials" | "clothing" | "safety" | "food" | "documents" | "misc";
  insightKey: string;
}): Promise<ActionResult<{ redirectTab: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = approveInsightSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid suggestion details." };

  const supabase = await createClient();

  if (parsed.data.targetType === "equipment_item") {
    const { data: existing } = await supabase
      .from("outing_equipment_items")
      .select("id")
      .eq("outing_id", parsed.data.outingId)
      .ilike("name", parsed.data.title)
      .limit(1);
    if (existing && existing.length > 0) {
      return { ok: false, error: "That equipment item is already on the outing list." };
    }

    const { error } = await supabase.from("outing_equipment_items").insert({
      outing_id: parsed.data.outingId,
      name: parsed.data.title,
      quantity: 1,
      scope: "shared",
      status: "needed",
      is_essential: true,
      notes: "Added from Outing Preparation Insights",
      created_by: user.id,
    });
    if (error) return { ok: false, error: toSafeErrorMessage(error, "Could not add equipment.") };

    revalidatePath(`/outings/${parsed.data.outingId}`);
    return { ok: true, data: { redirectTab: "equipment" }, message: "Added to Equipment list." };
  }

  // Checklist item path — reuse first checklist or create default
  const { data: lists } = await supabase
    .from("outing_checklists")
    .select("id")
    .eq("outing_id", parsed.data.outingId)
    .order("created_at", { ascending: true })
    .limit(1);

  let checklistId = lists?.[0]?.id ?? null;
  if (!checklistId) {
    const { data: created } = await supabase
      .from("outing_checklists")
      .insert({
        outing_id: parsed.data.outingId,
        title: "Preparation Checklist",
        created_by: user.id,
      })
      .select("id")
      .single();
    checklistId = created?.id ?? null;
  }
  if (!checklistId) return { ok: false, error: "Could not access checklist." };

  const { error } = await supabase.from("outing_checklist_items").insert({
    checklist_id: checklistId,
    outing_id: parsed.data.outingId,
    label: parsed.data.title,
    category: parsed.data.category ?? "essentials",
    created_by: user.id,
  });

  if (error) {
    if (error.code === "23505") {
      return { ok: false, error: "That item is already on the checklist." };
    }
    return { ok: false, error: toSafeErrorMessage(error, "Could not add checklist item.") };
  }

  revalidatePath(`/outings/${parsed.data.outingId}`);
  return { ok: true, data: { redirectTab: "checklists" }, message: "Added to Checklist." };
}
