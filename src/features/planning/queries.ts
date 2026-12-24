import { cache } from "react";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type {
  ChecklistCategory,
  EquipmentScope,
  EquipmentStatus,
  FoodCategory,
  TaskPriority,
  TaskStatus,
} from "@/types/database";

export interface PlanningMemberOption {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface PlanningSummaryCounts {
  checklistDone: number;
  checklistTotal: number;
  equipmentPacked: number;
  equipmentTotal: number;
  equipmentMissingEssential: number;
  foodDone: number;
  foodTotal: number;
  tasksDone: number;
  tasksTotal: number;
  totalExpensesMinor: number;
  currencyCode: string;
}

export interface ChecklistView {
  id: string;
  title: string;
  description: string | null;
  sourceTemplate: string | null;
  items: {
    id: string;
    label: string;
    category: ChecklistCategory;
    isCompleted: boolean;
    completedByName: string | null;
    completedAt: string | null;
  }[];
}

export interface EquipmentView {
  id: string;
  name: string;
  quantity: number;
  unit: string | null;
  scope: EquipmentScope;
  status: EquipmentStatus;
  isEssential: boolean;
  assignedTo: string | null;
  assigneeName: string | null;
  notes: string | null;
}

export interface FoodItemView {
  id: string;
  name: string;
  category: FoodCategory;
  quantityLabel: string | null;
  dietaryNotes: string | null;
  assignedTo: string | null;
  assigneeName: string | null;
  isPurchased: boolean;
  purchasedByName: string | null;
}

export interface TaskView {
  id: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate: string | null;
  createdBy: string | null;
  assignees: { userId: string; displayName: string }[];
}

/**
 * Request-scoped group member options deduplicated via React cache().
 * Never shared across requests or accounts.
 */
export const getGroupMemberOptions = cache(
  async (groupId: string): Promise<PlanningMemberOption[]> => {
    if (!isSupabaseConfigured() || !isValidUuid(groupId)) return [];
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("group_members")
      .select("user_id, profiles(display_name, avatar_url)")
      .eq("group_id", groupId)
      .order("joined_at", { ascending: true });

    if (error || !data) return [];
    return data.map((row) => {
      const profile = row.profiles as unknown as {
        display_name: string;
        avatar_url: string | null;
      } | null;
      return {
        userId: row.user_id,
        displayName: profile?.display_name ?? "Explorer",
        avatarUrl: profile?.avatar_url ?? null,
      };
    });
  },
);

/**
 * Lightweight parallel summary counters for the Outing Overview tab.
 * Fetches strictly minimal columns to keep TTFB and payloads tiny.
 */
export async function getOutingPlanningSummary(outingId: string): Promise<PlanningSummaryCounts> {
  const empty: PlanningSummaryCounts = {
    checklistDone: 0,
    checklistTotal: 0,
    equipmentPacked: 0,
    equipmentTotal: 0,
    equipmentMissingEssential: 0,
    foodDone: 0,
    foodTotal: 0,
    tasksDone: 0,
    tasksTotal: 0,
    totalExpensesMinor: 0,
    currencyCode: "INR",
  };
  if (!isSupabaseConfigured() || !isValidUuid(outingId)) return empty;

  const supabase = await createClient();
  const [checkRes, eqRes, foodRes, taskRes, expRes] = await Promise.all([
    supabase
      .from("outing_checklist_items")
      .select("is_completed")
      .eq("outing_id", outingId)
      .limit(500),
    supabase
      .from("outing_equipment_items")
      .select("status, is_essential, assigned_to")
      .eq("outing_id", outingId)
      .limit(500),
    supabase.from("outing_food_items").select("is_purchased").eq("outing_id", outingId).limit(500),
    supabase.from("outing_tasks").select("status").eq("outing_id", outingId).limit(500),
    supabase
      .from("outing_expenses")
      .select("amount_minor, currency_code")
      .eq("outing_id", outingId)
      .limit(500),
  ]);

  const checkItems = checkRes.data ?? [];
  const eqItems = eqRes.data ?? [];
  const foodItems = foodRes.data ?? [];
  const taskItems = taskRes.data ?? [];
  const expItems = expRes.data ?? [];

  return {
    checklistTotal: checkItems.length,
    checklistDone: checkItems.filter((i) => i.is_completed).length,
    equipmentTotal: eqItems.length,
    equipmentPacked: eqItems.filter((i) => i.status === "packed").length,
    equipmentMissingEssential: eqItems.filter(
      (i) => i.is_essential && !i.assigned_to && i.status === "needed",
    ).length,
    foodTotal: foodItems.length,
    foodDone: foodItems.filter((i) => i.is_purchased).length,
    tasksTotal: taskItems.length,
    tasksDone: taskItems.filter((i) => i.status === "completed").length,
    totalExpensesMinor: expItems.reduce((sum, e) => sum + Number(e.amount_minor), 0),
    currencyCode: expItems[0]?.currency_code ?? "INR",
  };
}

export async function getOutingChecklists(outingId: string): Promise<ChecklistView[]> {
  if (!isSupabaseConfigured() || !isValidUuid(outingId)) return [];
  const supabase = await createClient();
  const [listsRes, itemsRes] = await Promise.all([
    supabase
      .from("outing_checklists")
      .select("id, title, description, source_template")
      .eq("outing_id", outingId)
      .order("created_at", { ascending: true })
      .limit(20),
    supabase
      .from("outing_checklist_items")
      .select(
        "id, checklist_id, label, category, is_completed, completed_at, sort_order, profiles!outing_checklist_items_completed_by_fkey(display_name)",
      )
      .eq("outing_id", outingId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(300),
  ]);

  if (listsRes.error || !listsRes.data) return [];
  const itemsByList = new Map<string, ChecklistView["items"]>();
  for (const item of itemsRes.data ?? []) {
    const profile = item.profiles as unknown as { display_name: string } | null;
    const list = itemsByList.get(item.checklist_id) ?? [];
    list.push({
      id: item.id,
      label: item.label,
      category: item.category,
      isCompleted: item.is_completed,
      completedByName: profile?.display_name ?? null,
      completedAt: item.completed_at,
    });
    itemsByList.set(item.checklist_id, list);
  }

  return listsRes.data.map((l) => ({
    id: l.id,
    title: l.title,
    description: l.description,
    sourceTemplate: l.source_template,
    items: itemsByList.get(l.id) ?? [],
  }));
}

export async function getOutingEquipment(outingId: string): Promise<EquipmentView[]> {
  if (!isSupabaseConfigured() || !isValidUuid(outingId)) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_equipment_items")
    .select(
      "id, name, quantity, unit, scope, status, is_essential, assigned_to, notes, profiles!outing_equipment_items_assigned_to_fkey(display_name)",
    )
    .eq("outing_id", outingId)
    .order("is_essential", { ascending: false })
    .order("status", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(150);

  if (error || !data) return [];
  return data.map((row) => {
    const profile = row.profiles as unknown as { display_name: string } | null;
    return {
      id: row.id,
      name: row.name,
      quantity: row.quantity,
      unit: row.unit,
      scope: row.scope,
      status: row.status,
      isEssential: row.is_essential,
      assignedTo: row.assigned_to,
      assigneeName: profile?.display_name ?? null,
      notes: row.notes,
    };
  });
}

export async function getOutingFoodItems(outingId: string): Promise<FoodItemView[]> {
  if (!isSupabaseConfigured() || !isValidUuid(outingId)) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_food_items")
    .select(
      "id, name, category, quantity_label, dietary_notes, assigned_to, is_purchased, assignee:profiles!outing_food_items_assigned_to_fkey(display_name), buyer:profiles!outing_food_items_purchased_by_fkey(display_name)",
    )
    .eq("outing_id", outingId)
    .order("category", { ascending: true })
    .order("is_purchased", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(150);

  if (error || !data) return [];
  return data.map((row) => {
    const assignee = row.assignee as unknown as { display_name: string } | null;
    const buyer = row.buyer as unknown as { display_name: string } | null;
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      quantityLabel: row.quantity_label,
      dietaryNotes: row.dietary_notes,
      assignedTo: row.assigned_to,
      assigneeName: assignee?.display_name ?? null,
      isPurchased: row.is_purchased,
      purchasedByName: buyer?.display_name ?? null,
    };
  });
}

export async function getOutingTasks(outingId: string): Promise<TaskView[]> {
  if (!isSupabaseConfigured() || !isValidUuid(outingId)) return [];
  const user = await getCurrentUser();
  if (!user) return [];

  const supabase = await createClient();
  const [tasksRes, assigneesRes] = await Promise.all([
    supabase
      .from("outing_tasks")
      .select("id, title, description, priority, status, due_date, created_by")
      .eq("outing_id", outingId)
      .order("status", { ascending: true })
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(150),
    supabase
      .from("outing_task_assignees")
      .select("task_id, user_id, profiles(display_name)")
      .eq("outing_id", outingId),
  ]);

  if (tasksRes.error || !tasksRes.data) return [];
  const map = new Map<string, { userId: string; displayName: string }[]>();
  for (const row of assigneesRes.data ?? []) {
    const profile = row.profiles as unknown as { display_name: string } | null;
    const list = map.get(row.task_id) ?? [];
    list.push({ userId: row.user_id, displayName: profile?.display_name ?? "Explorer" });
    map.set(row.task_id, list);
  }

  return tasksRes.data.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    priority: t.priority,
    status: t.status,
    dueDate: t.due_date,
    createdBy: t.created_by,
    assignees: map.get(t.id) ?? [],
  }));
}
