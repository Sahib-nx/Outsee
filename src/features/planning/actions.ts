"use server";

import { revalidatePath } from "next/cache";
import {
  createChecklistItemSchema,
  createChecklistSchema,
  createEquipmentSchema,
  createFoodItemSchema,
  createTaskSchema,
} from "@/features/planning/schemas";
import { CHECKLIST_TEMPLATES } from "@/features/planning/templates";
import { formatZodErrors, toSafeErrorMessage } from "@/lib/errors";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { EquipmentStatus, TaskStatus } from "@/types/database";
import type { ActionResult } from "@/types/result";

function revalidateOuting(outingId: string) {
  revalidatePath(`/outings/${outingId}`);
}

// ---------------------------------------------------------------------------
// Checklists
// ---------------------------------------------------------------------------
export async function createChecklistAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = createChecklistSchema.safeParse({
    outingId: formData.get("outingId"),
    title: formData.get("title"),
    description: formData.get("description") ?? "",
    useTemplate: formData.get("useTemplate") || "none",
  });
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please check the checklist details.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  const templateKey = parsed.data.useTemplate === "none" ? null : parsed.data.useTemplate;
  const { data: checklist, error } = await supabase
    .from("outing_checklists")
    .insert({
      outing_id: parsed.data.outingId,
      title: parsed.data.title,
      description: parsed.data.description,
      source_template: templateKey,
      created_by: user.id,
    })
    .select("id")
    .single();

  if (error || !checklist) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not create checklist.") };
  }

  if (templateKey) {
    const template = CHECKLIST_TEMPLATES[templateKey];
    if (template) {
      const rows = template.items.map((item, idx) => ({
        checklist_id: checklist.id,
        outing_id: parsed.data.outingId,
        label: item.label,
        category: item.category,
        sort_order: idx,
        created_by: user.id,
      }));
      await supabase.from("outing_checklist_items").insert(rows);
    }
  }

  revalidateOuting(parsed.data.outingId);
  return { ok: true, data: undefined, message: "Checklist created." };
}

export async function addChecklistItemAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = createChecklistItemSchema.safeParse({
    checklistId: formData.get("checklistId"),
    outingId: formData.get("outingId"),
    label: formData.get("label"),
    category: formData.get("category") || "essentials",
    clientRequestId: formData.get("clientRequestId") || undefined,
  });
  if (!parsed.success) {
    return { ok: false, error: "Enter a valid checklist item." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("outing_checklist_items").insert({
    checklist_id: parsed.data.checklistId,
    outing_id: parsed.data.outingId,
    label: parsed.data.label,
    category: parsed.data.category,
    client_request_id: parsed.data.clientRequestId ?? null,
    created_by: user.id,
  });

  if (error) {
    if (error.code === "23505") {
      return { ok: false, error: "That item is already on this checklist." };
    }
    return { ok: false, error: toSafeErrorMessage(error, "Could not add item.") };
  }

  revalidateOuting(parsed.data.outingId);
  return { ok: true, data: undefined };
}

export async function toggleChecklistItemAction(
  itemId: string,
  outingId: string,
  isCompleted: boolean,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(itemId) || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_checklist_items")
    .update({
      is_completed: isCompleted,
      completed_by: isCompleted ? user.id : null,
      completed_at: isCompleted ? new Date().toISOString() : null,
    })
    .eq("id", itemId)
    .eq("outing_id", outingId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not update item.") };
  }

  revalidateOuting(outingId);
  return { ok: true, data: undefined };
}

export async function deleteChecklistItemAction(
  itemId: string,
  outingId: string,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(itemId) || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_checklist_items")
    .delete()
    .eq("id", itemId)
    .eq("outing_id", outingId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, error: "Only the creator or an outing admin can remove this item." };
  }

  revalidateOuting(outingId);
  return { ok: true, data: undefined };
}

// ---------------------------------------------------------------------------
// Equipment
// ---------------------------------------------------------------------------
export async function addEquipmentItemAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = createEquipmentSchema.safeParse({
    outingId: formData.get("outingId"),
    name: formData.get("name"),
    quantity: formData.get("quantity") || 1,
    unit: formData.get("unit") ?? "",
    scope: formData.get("scope") || "shared",
    isEssential: formData.get("isEssential") === "on",
    assignedTo: formData.get("assignedTo") ?? "",
    notes: formData.get("notes") ?? "",
  });
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please check the equipment fields.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const status: EquipmentStatus = parsed.data.assignedTo ? "assigned" : "needed";
  const supabase = await createClient();
  const { error } = await supabase.from("outing_equipment_items").insert({
    outing_id: parsed.data.outingId,
    name: parsed.data.name,
    quantity: parsed.data.quantity,
    unit: parsed.data.unit,
    scope: parsed.data.scope,
    is_essential: parsed.data.isEssential,
    assigned_to: parsed.data.assignedTo,
    status,
    notes: parsed.data.notes,
    created_by: user.id,
  });

  if (error) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not add equipment item.") };
  }

  revalidateOuting(parsed.data.outingId);
  return { ok: true, data: undefined, message: "Equipment added." };
}

export async function updateEquipmentStatusAction(
  itemId: string,
  outingId: string,
  updates: { status?: EquipmentStatus; assignedTo?: string | null },
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(itemId) || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  const payload: { status?: EquipmentStatus; assigned_to?: string | null } = {};
  if (updates.status) payload.status = updates.status;
  if (updates.assignedTo !== undefined) {
    if (updates.assignedTo !== null && !isValidUuid(updates.assignedTo)) {
      return { ok: false, error: "Invalid assignee." };
    }
    payload.assigned_to = updates.assignedTo;
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_equipment_items")
    .update(payload)
    .eq("id", itemId)
    .eq("outing_id", outingId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not update equipment.") };
  }

  revalidateOuting(outingId);
  return { ok: true, data: undefined };
}

// ---------------------------------------------------------------------------
// Food & Supplies
// ---------------------------------------------------------------------------
export async function addFoodItemAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = createFoodItemSchema.safeParse({
    outingId: formData.get("outingId"),
    name: formData.get("name"),
    category: formData.get("category") || "snacks",
    quantityLabel: formData.get("quantityLabel") ?? "",
    dietaryNotes: formData.get("dietaryNotes") ?? "",
    assignedTo: formData.get("assignedTo") ?? "",
  });
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please check the food item fields.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("outing_food_items").insert({
    outing_id: parsed.data.outingId,
    name: parsed.data.name,
    category: parsed.data.category,
    quantity_label: parsed.data.quantityLabel,
    dietary_notes: parsed.data.dietaryNotes,
    assigned_to: parsed.data.assignedTo,
    created_by: user.id,
  });

  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        error: "That food item is already listed in this category (avoiding duplicate purchases).",
      };
    }
    return { ok: false, error: toSafeErrorMessage(error, "Could not add food item.") };
  }

  revalidateOuting(parsed.data.outingId);
  return { ok: true, data: undefined, message: "Item added." };
}

export async function toggleFoodPurchasedAction(
  itemId: string,
  outingId: string,
  isPurchased: boolean,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(itemId) || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_food_items")
    .update({
      is_purchased: isPurchased,
      purchased_by: isPurchased ? user.id : null,
      purchased_at: isPurchased ? new Date().toISOString() : null,
    })
    .eq("id", itemId)
    .eq("outing_id", outingId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not update item.") };
  }

  revalidateOuting(outingId);
  return { ok: true, data: undefined };
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------
export async function createTaskAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const assigneeIds = formData
    .getAll("assigneeIds")
    .map(String)
    .filter((id) => isValidUuid(id));

  const parsed = createTaskSchema.safeParse({
    outingId: formData.get("outingId"),
    title: formData.get("title"),
    description: formData.get("description") ?? "",
    priority: formData.get("priority") || "medium",
    dueDate: formData.get("dueDate") ?? "",
    assigneeIds,
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Please check the task details.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  const { data: task, error } = await supabase
    .from("outing_tasks")
    .insert({
      outing_id: parsed.data.outingId,
      title: parsed.data.title,
      description: parsed.data.description,
      priority: parsed.data.priority,
      due_date: parsed.data.dueDate,
      status: "pending",
      created_by: user.id,
    })
    .select("id")
    .single();

  if (error || !task) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not create task.") };
  }

  if (parsed.data.assigneeIds.length > 0) {
    const rows = Array.from(new Set(parsed.data.assigneeIds)).map((uid) => ({
      task_id: task.id,
      outing_id: parsed.data.outingId,
      user_id: uid,
    }));
    await supabase.from("outing_task_assignees").insert(rows);
  }

  revalidateOuting(parsed.data.outingId);
  return { ok: true, data: undefined, message: "Task created." };
}

export async function updateTaskStatusAction(
  taskId: string,
  outingId: string,
  status: TaskStatus,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(taskId) || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_tasks")
    .update({
      status,
      completed_at: status === "completed" ? new Date().toISOString() : null,
    })
    .eq("id", taskId)
    .eq("outing_id", outingId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return {
      ok: false,
      error: "Only assigned members, the task creator, or outing admins can update this task.",
    };
  }

  revalidateOuting(outingId);
  return { ok: true, data: undefined };
}

export async function deleteTaskAction(taskId: string, outingId: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(taskId) || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_tasks")
    .delete()
    .eq("id", taskId)
    .eq("outing_id", outingId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, error: "Only the task creator or an outing admin can delete this task." };
  }

  revalidateOuting(outingId);
  return { ok: true, data: undefined };
}
