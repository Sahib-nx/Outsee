"use server";

import { revalidatePath } from "next/cache";
import { calculateOutingBalances } from "@/features/expenses/calculations";
import { getOutingExpensesWithMembers } from "@/features/expenses/queries";
import { toSafeErrorMessage } from "@/lib/errors";
import { getServerAdminClient } from "@/lib/supabase/admin";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { ActionResult } from "@/types/result";

export interface OutingDeletePreview {
  title: string;
  status: string;
  canCancelInstead: boolean;
  expenseCount: number;
  settlementCount: number;
  hasSplit: boolean;
  hasAiSummary: boolean;
  unpaidMinor: number;
  currencyCode: string;
  checklistCount: number;
  equipmentCount: number;
  foodCount: number;
  taskCount: number;
  stopCount: number;
  messageCount: number;
  fileCount: number;
}

export interface GroupDeletePreview {
  name: string;
  outingCount: number;
  memberCount: number;
  expenseCount: number;
  unpaidMinor: number;
  currencyCode: string;
  messageCount: number;
  fileCount: number;
  splitCount: number;
  summaryCount: number;
}

async function removeStoragePathsInChunks(
  bucket: "receipts" | "chat-media",
  paths: string[],
): Promise<void> {
  const unique = Array.from(new Set(paths.filter(Boolean)));
  if (unique.length === 0) return;
  const admin = getServerAdminClient();
  if (!admin) return;
  for (let i = 0; i < unique.length; i += 100) {
    await admin.storage.from(bucket).remove(unique.slice(i, i + 100));
  }
}

/**
 * Lazy-loaded strictly when the group owner opens the Delete Outing confirmation dialog.
 */
export async function getOutingDeletePreviewAction(
  outingId: string,
): Promise<ActionResult<OutingDeletePreview>> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(outingId)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { data: isOwner } = await supabase.rpc("is_outing_owner", { p_outing_id: outingId });
  if (!isOwner) {
    return { ok: false, error: "Only the group owner can delete this outing." };
  }

  const { data: outing } = await supabase
    .from("outings")
    .select("id, group_id, title, status")
    .eq("id", outingId)
    .maybeSingle();
  if (!outing) return { ok: false, error: "Outing not found." };

  const [expBundle, checkRes, eqRes, foodRes, taskRes, stopRes, convRes, receiptRes, summaryRes] =
    await Promise.all([
      getOutingExpensesWithMembers(outing.id, outing.group_id),
      supabase
        .from("outing_checklists")
        .select("id", { count: "exact", head: true })
        .eq("outing_id", outingId),
      supabase
        .from("outing_equipment_items")
        .select("id", { count: "exact", head: true })
        .eq("outing_id", outingId),
      supabase
        .from("outing_food_items")
        .select("id", { count: "exact", head: true })
        .eq("outing_id", outingId),
      supabase
        .from("outing_tasks")
        .select("id", { count: "exact", head: true })
        .eq("outing_id", outingId),
      supabase
        .from("outing_stops")
        .select("id", { count: "exact", head: true })
        .eq("outing_id", outingId),
      supabase.from("conversations").select("id").eq("outing_id", outingId).maybeSingle(),
      supabase
        .from("outing_expenses")
        .select("id", { count: "exact", head: true })
        .eq("outing_id", outingId)
        .not("receipt_path", "is", null),
      supabase
        .from("outing_money_summaries")
        .select("outing_id")
        .eq("outing_id", outingId)
        .maybeSingle(),
    ]);

  let messageCount = 0;
  let chatFileCount = 0;
  if (convRes.data?.id) {
    const [mRes, aRes] = await Promise.all([
      supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", convRes.data.id),
      supabase
        .from("message_attachments")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", convRes.data.id),
    ]);
    messageCount = mRes.count ?? 0;
    chatFileCount = aRes.count ?? 0;
  }

  const unpaidMinor = expBundle.expensesData.summary.suggestedSettlements.reduce(
    (sum, s) => sum + s.amountMinor,
    0,
  );

  return {
    ok: true,
    data: {
      title: outing.title,
      status: outing.status,
      canCancelInstead: outing.status !== "cancelled" && outing.status !== "archived",
      expenseCount: expBundle.expensesData.expenses.length,
      settlementCount: expBundle.expensesData.settlements.length,
      hasSplit: Boolean(expBundle.expensesData.split),
      hasAiSummary: Boolean(!summaryRes.error && summaryRes.data),
      unpaidMinor,
      currencyCode: expBundle.expensesData.currencyCode,
      checklistCount: checkRes.count ?? 0,
      equipmentCount: eqRes.count ?? 0,
      foodCount: foodRes.count ?? 0,
      taskCount: taskRes.count ?? 0,
      stopCount: stopRes.count ?? 0,
      messageCount,
      fileCount: (receiptRes.count ?? 0) + chatFileCount,
    },
  };
}

/**
 * Lazy-loaded strictly when the group owner opens the Delete Group confirmation dialog.
 */
export async function getGroupDeletePreviewAction(
  groupId: string,
): Promise<ActionResult<GroupDeletePreview>> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(groupId)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { data: myMembership } = await supabase
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!myMembership || myMembership.role !== "owner") {
    return { ok: false, error: "Only the group owner can delete this group." };
  }

  const [groupRes, outingsRes, membersRes, convsRes] = await Promise.all([
    supabase.from("groups").select("id, name").eq("id", groupId).maybeSingle(),
    supabase.from("outings").select("id").eq("group_id", groupId),
    supabase.from("group_members").select("user_id").eq("group_id", groupId),
    supabase.from("conversations").select("id").eq("group_id", groupId),
  ]);

  if (!groupRes.data) return { ok: false, error: "Group not found." };

  const outingIds = (outingsRes.data ?? []).map((o) => o.id);
  const memberIds = (membersRes.data ?? []).map((m) => m.user_id);
  const convIds = (convsRes.data ?? []).map((c) => c.id);

  const [expRes, payersRes, sharesRes, settlementsRes, splitsRes, summariesRes, msgsRes, attsRes] =
    await Promise.all([
      outingIds.length
        ? supabase
            .from("outing_expenses")
            .select("id, outing_id, amount_minor, currency_code, receipt_path")
            .in("outing_id", outingIds)
        : Promise.resolve({ data: [] }),
      outingIds.length
        ? supabase
            .from("outing_expense_payers")
            .select("expense_id, outing_id, user_id, amount_minor")
            .in("outing_id", outingIds)
        : Promise.resolve({ data: [] }),
      outingIds.length
        ? supabase
            .from("outing_expense_shares")
            .select("expense_id, outing_id, user_id, share_amount_minor, is_included")
            .in("outing_id", outingIds)
        : Promise.resolve({ data: [] }),
      outingIds.length
        ? supabase
            .from("outing_settlements")
            .select("outing_id, from_user_id, to_user_id, amount_minor, status")
            .in("outing_id", outingIds)
        : Promise.resolve({ data: [] }),
      outingIds.length
        ? supabase
            .from("outing_expense_splits")
            .select("outing_id", { count: "exact", head: true })
            .in("outing_id", outingIds)
        : Promise.resolve({ count: 0 }),
      outingIds.length
        ? supabase
            .from("outing_money_summaries")
            .select("outing_id", { count: "exact", head: true })
            .in("outing_id", outingIds)
        : Promise.resolve({ count: 0, error: null }),
      convIds.length
        ? supabase
            .from("messages")
            .select("id", { count: "exact", head: true })
            .in("conversation_id", convIds)
        : Promise.resolve({ count: 0 }),
      convIds.length
        ? supabase
            .from("message_attachments")
            .select("id", { count: "exact", head: true })
            .in("conversation_id", convIds)
        : Promise.resolve({ count: 0 }),
    ]);

  // Compute total unpaid balance across all outings in this group deterministically
  let unpaidMinor = 0;
  for (const oid of outingIds) {
    const oExps = (expRes.data ?? [])
      .filter((e) => e.outing_id === oid)
      .map((e) => ({
        id: e.id,
        amountMinor: Number(e.amount_minor),
        payers: (payersRes.data ?? [])
          .filter((p) => p.expense_id === e.id)
          .map((p) => ({ userId: p.user_id, amountMinor: Number(p.amount_minor) })),
        shares: (sharesRes.data ?? [])
          .filter((s) => s.expense_id === e.id)
          .map((s) => ({
            userId: s.user_id,
            shareAmountMinor: Number(s.share_amount_minor),
            isIncluded: s.is_included,
          })),
      }));
    const oSettles = (settlementsRes.data ?? [])
      .filter((s) => s.outing_id === oid)
      .map((s) => ({
        fromUserId: s.from_user_id,
        toUserId: s.to_user_id,
        amountMinor: Number(s.amount_minor),
        status: s.status,
      }));
    if (oExps.length > 0) {
      const calc = calculateOutingBalances({ memberIds, expenses: oExps, settlements: oSettles });
      unpaidMinor += calc.suggestedSettlements.reduce((sum, s) => sum + s.amountMinor, 0);
    }
  }

  const receiptCount = (expRes.data ?? []).filter((e) => Boolean(e.receipt_path)).length;

  return {
    ok: true,
    data: {
      name: groupRes.data.name,
      outingCount: outingIds.length,
      memberCount: memberIds.length,
      expenseCount: (expRes.data ?? []).length,
      unpaidMinor,
      currencyCode: expRes.data?.[0]?.currency_code ?? "INR",
      messageCount: msgsRes.count ?? 0,
      fileCount: receiptCount + (attsRes.count ?? 0),
      splitCount: splitsRes.count ?? 0,
      summaryCount: !summariesRes.error ? (summariesRes.count ?? 0) : 0,
    },
  };
}

/**
 * Permanently delete a single outing, its cascaded rows (splits, AI summaries, chat, planning),
 * and uploaded files (receipts + chat-media). Enforced server-side AND via RLS `outings_delete_owner`.
 */
export async function deleteOutingAction(
  outingId: string,
): Promise<ActionResult<{ redirectHref: string }>> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(outingId)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { data: isOwner } = await supabase.rpc("is_outing_owner", { p_outing_id: outingId });
  if (!isOwner) {
    return { ok: false, error: "Only the group owner can delete this outing." };
  }

  const { data: outing } = await supabase
    .from("outings")
    .select("id, group_id, title")
    .eq("id", outingId)
    .maybeSingle();
  if (!outing) return { ok: false, error: "Outing not found." };

  const [membersRes, receiptsRes, convRes] = await Promise.all([
    supabase.from("group_members").select("user_id").eq("group_id", outing.group_id),
    supabase
      .from("outing_expenses")
      .select("receipt_path")
      .eq("outing_id", outingId)
      .not("receipt_path", "is", null),
    supabase.from("conversations").select("id").eq("outing_id", outingId).maybeSingle(),
  ]);

  let chatPaths: string[] = [];
  if (convRes.data?.id) {
    const { data: atts } = await supabase
      .from("message_attachments")
      .select("storage_path")
      .eq("conversation_id", convRes.data.id);
    chatPaths = (atts ?? []).map((a) => a.storage_path).filter(Boolean);
  }
  const receiptPaths = (receiptsRes.data ?? [])
    .map((r) => r.receipt_path)
    .filter((p): p is string => Boolean(p));

  // Delete database record under caller's authenticated RLS session (`outings_delete_owner`)
  const { data: deleted, error } = await supabase
    .from("outings")
    .delete()
    .eq("id", outingId)
    .select("id")
    .maybeSingle();

  if (error || !deleted) {
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Only the group owner can delete this outing."),
    };
  }

  // Remove uploaded Storage files and write former-member tombstone (best-effort after DB commit)
  await Promise.all([
    removeStoragePathsInChunks("receipts", receiptPaths),
    removeStoragePathsInChunks("chat-media", chatPaths),
    (async () => {
      const admin = getServerAdminClient();
      if (!admin) return;
      const memberIds = (membersRes.data ?? []).map((m) => m.user_id);
      await admin.from("deleted_records").upsert(
        {
          entity_type: "outing",
          entity_id: outing.id,
          group_id: outing.group_id,
          title: outing.title,
          member_ids: memberIds,
          deleted_by: user.id,
        },
        { onConflict: "entity_type,entity_id" },
      );
    })(),
  ]);

  revalidatePath("/outings");
  revalidatePath("/dashboard");
  revalidatePath(`/groups/${outing.group_id}`);
  revalidatePath(`/outings/${outing.id}`);

  return {
    ok: true,
    data: { redirectHref: `/groups/${outing.group_id}` },
    message: "Outing deleted.",
  };
}

/**
 * Permanently delete a group and ALL of its outings, splits, AI summaries, chats, and files.
 * Requires exact typed group name confirmation. Enforced server-side AND via RLS `groups_delete_owner`.
 */
export async function deleteGroupAction(
  groupId: string,
  typedName: string,
): Promise<ActionResult<{ redirectHref: string }>> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(groupId)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const [{ data: myMembership }, { data: group }] = await Promise.all([
    supabase
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase.from("groups").select("id, name").eq("id", groupId).maybeSingle(),
  ]);

  if (!myMembership || myMembership.role !== "owner") {
    return { ok: false, error: "Only the group owner can delete this group." };
  }
  if (!group) return { ok: false, error: "Group not found." };
  if (typedName.trim() !== group.name.trim()) {
    return { ok: false, error: `Type "${group.name}" exactly to confirm deletion.` };
  }

  const [membersRes, outingsRes, convsRes] = await Promise.all([
    supabase.from("group_members").select("user_id").eq("group_id", groupId),
    supabase.from("outings").select("id, title").eq("group_id", groupId),
    supabase.from("conversations").select("id").eq("group_id", groupId),
  ]);

  const outingIds = (outingsRes.data ?? []).map((o) => o.id);
  const convIds = (convsRes.data ?? []).map((c) => c.id);

  const [receiptsRes, attsRes] = await Promise.all([
    outingIds.length
      ? supabase
          .from("outing_expenses")
          .select("receipt_path")
          .in("outing_id", outingIds)
          .not("receipt_path", "is", null)
      : Promise.resolve({ data: [] }),
    convIds.length
      ? supabase.from("message_attachments").select("storage_path").in("conversation_id", convIds)
      : Promise.resolve({ data: [] }),
  ]);

  const receiptPaths = (receiptsRes.data ?? [])
    .map((r) => r.receipt_path)
    .filter((p): p is string => Boolean(p));
  const chatPaths = (attsRes.data ?? []).map((a) => a.storage_path).filter(Boolean);
  const memberIds = (membersRes.data ?? []).map((m) => m.user_id);

  // Delete database group under caller's authenticated RLS session (`groups_delete_owner`)
  const { data: deleted, error } = await supabase
    .from("groups")
    .delete()
    .eq("id", groupId)
    .select("id")
    .maybeSingle();

  if (error || !deleted) {
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Only the group owner can delete this group."),
    };
  }

  // Clean up Storage objects and record tombstones for the group and all deleted outings
  await Promise.all([
    removeStoragePathsInChunks("receipts", receiptPaths),
    removeStoragePathsInChunks("chat-media", chatPaths),
    (async () => {
      const admin = getServerAdminClient();
      if (!admin) return;
      const tombstones = [
        {
          entity_type: "group" as const,
          entity_id: group.id,
          group_id: group.id,
          title: group.name,
          member_ids: memberIds,
          deleted_by: user.id,
        },
        ...(outingsRes.data ?? []).map((o) => ({
          entity_type: "outing" as const,
          entity_id: o.id,
          group_id: group.id,
          title: o.title,
          member_ids: memberIds,
          deleted_by: user.id,
        })),
      ];
      await admin
        .from("deleted_records")
        .upsert(tombstones, { onConflict: "entity_type,entity_id" });
    })(),
  ]);

  revalidatePath("/groups");
  revalidatePath("/outings");
  revalidatePath("/dashboard");
  revalidatePath(`/groups/${group.id}`);

  return { ok: true, data: { redirectHref: "/groups" }, message: "Group deleted." };
}
