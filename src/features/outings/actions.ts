"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  changeOutingStatusSchema,
  createOutingSchema,
  updateOutingSchema,
} from "@/features/outings/schemas";
import { formatZodErrors, toSafeErrorMessage } from "@/lib/errors";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { OutingRsvpStatus } from "@/types/database";
import type { ActionResult } from "@/types/result";

export async function createOutingAction(
  _prevState: ActionResult<{ outingId: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ outingId: string }>> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "You must be signed in to create an outing." };
  }

  const parsed = createOutingSchema.safeParse({
    groupId: formData.get("groupId"),
    title: formData.get("title"),
    description: formData.get("description") ?? "",
    activityType: formData.get("activityType") || "trekking",
    proposedDate: formData.get("proposedDate") ?? "",
    endDate: formData.get("endDate") ?? "",
    destinationName: formData.get("destinationName") ?? "",
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted fields.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  const { data: outing, error } = await supabase
    .from("outings")
    .insert({
      group_id: parsed.data.groupId,
      created_by: user.id,
      title: parsed.data.title,
      description: parsed.data.description,
      activity_type: parsed.data.activityType,
      proposed_date: parsed.data.proposedDate,
      end_date: parsed.data.endDate,
      destination_name: parsed.data.destinationName,
      status: "planned",
    })
    .select("id")
    .single();

  if (error || !outing) {
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Could not create outing. Check your group membership."),
    };
  }

  // Register creator as organizer participant (non-fatal if constraint triggers)
  await supabase.from("outing_members").upsert(
    {
      outing_id: outing.id,
      user_id: user.id,
      rsvp_status: "going",
      role: "organizer",
    },
    { onConflict: "outing_id,user_id" },
  );

  revalidatePath("/outings");
  revalidatePath("/dashboard");
  revalidatePath(`/groups/${parsed.data.groupId}`);
  redirect(`/outings/${outing.id}`);
}

export async function updateOutingAction(
  _prevState: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const parsed = updateOutingSchema.safeParse({
    outingId: formData.get("outingId"),
    title: formData.get("title"),
    description: formData.get("description") ?? "",
    activityType: formData.get("activityType") || "trekking",
    proposedDate: formData.get("proposedDate") ?? "",
    endDate: formData.get("endDate") ?? "",
    destinationName: formData.get("destinationName") ?? "",
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted fields.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  const { data: updated, error } = await supabase
    .from("outings")
    .update({
      title: parsed.data.title,
      description: parsed.data.description,
      activity_type: parsed.data.activityType,
      proposed_date: parsed.data.proposedDate,
      end_date: parsed.data.endDate,
      destination_name: parsed.data.destinationName,
    })
    .eq("id", parsed.data.outingId)
    .select("id")
    .maybeSingle();

  if (error || !updated) {
    return {
      ok: false,
      error: toSafeErrorMessage(
        error,
        "Could not update this outing. Check that you have permission to edit it.",
      ),
    };
  }

  revalidatePath(`/outings/${parsed.data.outingId}`);
  revalidatePath("/outings");
  revalidatePath("/dashboard");

  return { ok: true, data: undefined, message: "Outing updated." };
}

export async function changeOutingStatusAction(
  outingId: string,
  status: "planned" | "confirmed" | "completed" | "cancelled" | "archived",
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const parsed = changeOutingStatusSchema.safeParse({ outingId, status });
  if (!parsed.success) {
    return { ok: false, error: "Invalid status update." };
  }

  const now = new Date().toISOString();
  const updatePayload = {
    status: parsed.data.status,
    cancelled_at: parsed.data.status === "cancelled" ? now : null,
    archived_at: parsed.data.status === "archived" ? now : null,
  };

  const supabase = await createClient();
  const { data: updated, error } = await supabase
    .from("outings")
    .update(updatePayload)
    .eq("id", parsed.data.outingId)
    .select("id")
    .maybeSingle();

  if (error || !updated) {
    return {
      ok: false,
      error: toSafeErrorMessage(
        error,
        "Could not update outing status. Check that you have permission to modify it.",
      ),
    };
  }

  revalidatePath(`/outings/${parsed.data.outingId}`);
  revalidatePath("/outings");
  revalidatePath("/dashboard");

  return { ok: true, data: undefined, message: `Outing marked as ${parsed.data.status}.` };
}

export async function setOutingRsvpAction(
  outingId: string,
  rsvpStatus: OutingRsvpStatus,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  if (!["going", "maybe", "declined"].includes(rsvpStatus)) {
    return { ok: false, error: "Invalid RSVP option." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("outing_members").upsert(
    {
      outing_id: outingId,
      user_id: user.id,
      rsvp_status: rsvpStatus,
    },
    { onConflict: "outing_id,user_id" },
  );

  if (error) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not update your RSVP.") };
  }

  revalidatePath(`/outings/${outingId}`);
  return { ok: true, data: undefined, message: "RSVP saved." };
}
