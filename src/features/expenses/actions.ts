"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import {
  parseAmountToMinor,
  splitByPercentages,
  splitEqual,
  validateCustomSplit,
} from "@/features/expenses/calculations";
import { maybeGenerateOutingMoneySummary } from "@/features/expenses/money-summary-server";

function scheduleMoneySummary(outingId: string, opts?: { forceRetry?: boolean }): void {
  try {
    after(() => maybeGenerateOutingMoneySummary(outingId, opts));
  } catch {
    // Ignore outside Next.js request scope (e.g. direct unit tests)
  }
}
import {
  ALLOWED_RECEIPT_MIME_TYPES,
  createExpenseSchema,
  createMyExpenseSchema,
  MAX_RECEIPT_SIZE_BYTES,
  recordSettlementSchema,
  updateMyExpenseSchema,
} from "@/features/expenses/schemas";
import { formatZodErrors, toSafeErrorMessage } from "@/lib/errors";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { ActionResult } from "@/types/result";

type ServerSupabaseClient = Awaited<ReturnType<typeof createClient>>;

async function uploadReceiptFromFormData(
  supabase: ServerSupabaseClient,
  outingId: string,
  formData: FormData,
): Promise<{ ok: true; path: string | null } | { ok: false; error: string }> {
  const receiptFile = formData.get("receiptFile");
  if (!(receiptFile instanceof File) || receiptFile.size === 0) {
    return { ok: true, path: null };
  }
  if (
    !ALLOWED_RECEIPT_MIME_TYPES.includes(
      receiptFile.type as (typeof ALLOWED_RECEIPT_MIME_TYPES)[number],
    )
  ) {
    return { ok: false, error: "Receipt must be a JPG, PNG, WebP, or PDF file." };
  }
  if (receiptFile.size > MAX_RECEIPT_SIZE_BYTES) {
    return { ok: false, error: "Receipt file must be 5 MB or smaller." };
  }
  const ext =
    receiptFile.type === "application/pdf"
      ? "pdf"
      : receiptFile.type === "image/png"
        ? "png"
        : receiptFile.type === "image/webp"
          ? "webp"
          : "jpg";
  const storagePath = `${outingId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  const { error: uploadError } = await supabase.storage
    .from("receipts")
    .upload(storagePath, receiptFile, {
      contentType: receiptFile.type,
      cacheControl: "3600",
      upsert: false,
    });
  if (uploadError) {
    return {
      ok: false,
      error: toSafeErrorMessage(uploadError, "Could not upload receipt file."),
    };
  }
  return { ok: true, path: storagePath };
}

async function getOutingGroupContext(
  supabase: ServerSupabaseClient,
  outingId: string,
): Promise<{ memberIds: string[]; currencyCode: string } | null> {
  const { data: outing } = await supabase
    .from("outings")
    .select("group_id, currency_code")
    .eq("id", outingId)
    .maybeSingle();
  if (!outing) return null;
  const { data: members } = await supabase
    .from("group_members")
    .select("user_id")
    .eq("group_id", outing.group_id);
  const memberIds = (members ?? []).map((m) => m.user_id);
  return { memberIds, currencyCode: outing.currency_code ?? "INR" };
}

export async function recordExpenseAction(
  _prev: ActionResult<{ expenseId: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ expenseId: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = createExpenseSchema.safeParse({
    outingId: formData.get("outingId"),
    description: formData.get("description"),
    amount: formData.get("amount"),
    currencyCode: formData.get("currencyCode") || "INR",
    category: formData.get("category") || "other",
    splitMethod: formData.get("splitMethod") || "equal",
    expenseDate: formData.get("expenseDate") || new Date().toISOString().slice(0, 10),
    notes: formData.get("notes") ?? "",
    clientRequestId: formData.get("clientRequestId") || undefined,
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted expense details.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const totalMinor = parseAmountToMinor(parsed.data.amount);
  if (!totalMinor || totalMinor <= 0) {
    return { ok: false, error: "Enter a valid positive amount (up to 2 decimal places)." };
  }

  // Parse payer contributions JSON submitted by the form
  let rawPayers: { userId: string; amount: string }[] = [];
  try {
    const payersJson = String(formData.get("payersJson") ?? "[]");
    rawPayers = JSON.parse(payersJson) as { userId: string; amount: string }[];
  } catch {
    return { ok: false, error: "Invalid payer breakdown." };
  }

  const payers: { user_id: string; amount_minor: number }[] = [];
  let payerSum = 0;
  for (const p of rawPayers) {
    if (!isValidUuid(p.userId)) return { ok: false, error: "Invalid payer selected." };
    const amt = parseAmountToMinor(p.amount);
    if (amt === null) return { ok: false, error: "Enter valid payer amounts." };
    if (amt > 0) {
      payers.push({ user_id: p.userId, amount_minor: amt });
      payerSum += amt;
    }
  }
  if (payers.length === 0 || payerSum !== totalMinor) {
    return {
      ok: false,
      error: "Payer amounts must add up exactly to the total expense amount.",
    };
  }

  // Parse participant split data & calculate deterministically on the server
  let rawShares: { userId: string; included: boolean; value: string }[] = [];
  try {
    const sharesJson = String(formData.get("sharesJson") ?? "[]");
    rawShares = JSON.parse(sharesJson) as { userId: string; included: boolean; value: string }[];
  } catch {
    return { ok: false, error: "Invalid participant split data." };
  }

  let shares;
  try {
    if (parsed.data.splitMethod === "equal") {
      const included = rawShares.filter((s) => s.included).map((s) => s.userId);
      shares = splitEqual(totalMinor, included);
    } else if (parsed.data.splitMethod === "percentage") {
      const entries = rawShares
        .filter((s) => s.included)
        .map((s) => ({ userId: s.userId, percentage: Number(s.value || 0) }));
      shares = splitByPercentages(totalMinor, entries);
    } else {
      const entries = rawShares
        .filter((s) => s.included)
        .map((s) => {
          const minor = parseAmountToMinor(s.value || "0");
          if (minor === null) throw new Error("Enter valid custom amounts for each participant.");
          return { userId: s.userId, shareAmountMinor: minor };
        });
      shares = validateCustomSplit(totalMinor, entries);
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not calculate participant shares.",
    };
  }

  const supabase = await createClient();

  // Optional private receipt upload
  const receiptUpload = await uploadReceiptFromFormData(supabase, parsed.data.outingId, formData);
  if (!receiptUpload.ok) {
    return { ok: false, error: receiptUpload.error };
  }
  const receiptPath = receiptUpload.path;

  const { data: expenseId, error } = await supabase.rpc("record_outing_expense", {
    p_outing_id: parsed.data.outingId,
    p_description: parsed.data.description,
    p_amount_minor: totalMinor,
    p_currency_code: parsed.data.currencyCode,
    p_category: parsed.data.category,
    p_split_method: parsed.data.splitMethod,
    p_expense_date: parsed.data.expenseDate,
    p_receipt_path: receiptPath,
    p_notes: parsed.data.notes,
    p_payers: payers,
    p_shares: shares.map((s) => ({
      user_id: s.userId,
      share_amount_minor: s.shareAmountMinor,
      percentage: s.percentage ?? null,
      is_included: s.isIncluded,
    })),
    p_client_request_id: parsed.data.clientRequestId ?? null,
  });

  if (error || !expenseId) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not record expense.") };
  }

  revalidatePath(`/outings/${parsed.data.outingId}`);
  return { ok: true, data: { expenseId }, message: "Expense recorded." };
}

export async function recordMyExpenseAction(
  formData: FormData,
): Promise<ActionResult<{ expenseId: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = createMyExpenseSchema.safeParse({
    outingId: formData.get("outingId"),
    description: formData.get("description"),
    amount: formData.get("amount"),
    clientRequestId: formData.get("clientRequestId") || undefined,
  });
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please check the expense details.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const totalMinor = parseAmountToMinor(parsed.data.amount);
  if (!totalMinor || totalMinor <= 0) {
    return { ok: false, error: "Enter a valid positive amount (up to 2 decimal places)." };
  }

  const supabase = await createClient();
  const group = await getOutingGroupContext(supabase, parsed.data.outingId);
  if (!group || group.memberIds.length === 0) {
    return { ok: false, error: "Could not find this outing's members." };
  }

  let shares;
  try {
    shares = splitEqual(totalMinor, group.memberIds);
  } catch {
    return { ok: false, error: "Could not calculate the expense split." };
  }

  const receiptUpload = await uploadReceiptFromFormData(supabase, parsed.data.outingId, formData);
  if (!receiptUpload.ok) {
    return { ok: false, error: receiptUpload.error };
  }

  // Paid by is always the logged-in member; never trusted from the client.
  const { data: expenseId, error } = await supabase.rpc("record_outing_expense", {
    p_outing_id: parsed.data.outingId,
    p_description: parsed.data.description,
    p_amount_minor: totalMinor,
    p_currency_code: group.currencyCode,
    p_category: "other",
    p_split_method: "equal",
    p_expense_date: new Date().toISOString().slice(0, 10),
    p_receipt_path: receiptUpload.path,
    p_notes: null,
    p_payers: [{ user_id: user.id, amount_minor: totalMinor }],
    p_shares: shares.map((s) => ({
      user_id: s.userId,
      share_amount_minor: s.shareAmountMinor,
      percentage: s.percentage ?? null,
      is_included: s.isIncluded,
    })),
    p_client_request_id: parsed.data.clientRequestId ?? null,
  });

  if (error || !expenseId) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not add expense.") };
  }

  scheduleMoneySummary(parsed.data.outingId);
  revalidatePath(`/outings/${parsed.data.outingId}`);
  return { ok: true, data: { expenseId }, message: "Expense added." };
}

export async function updateMyExpenseAction(
  formData: FormData,
): Promise<ActionResult<{ expenseId: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = updateMyExpenseSchema.safeParse({
    outingId: formData.get("outingId"),
    expenseId: formData.get("expenseId"),
    description: formData.get("description"),
    amount: formData.get("amount"),
  });
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please check the expense details.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const totalMinor = parseAmountToMinor(parsed.data.amount);
  if (!totalMinor || totalMinor <= 0) {
    return { ok: false, error: "Enter a valid positive amount (up to 2 decimal places)." };
  }

  const supabase = await createClient();
  const group = await getOutingGroupContext(supabase, parsed.data.outingId);
  if (!group || group.memberIds.length === 0) {
    return { ok: false, error: "Could not find this outing's members." };
  }

  let shares;
  try {
    shares = splitEqual(totalMinor, group.memberIds);
  } catch {
    return { ok: false, error: "Could not calculate the expense split." };
  }

  const receiptUpload = await uploadReceiptFromFormData(supabase, parsed.data.outingId, formData);
  if (!receiptUpload.ok) {
    return { ok: false, error: receiptUpload.error };
  }

  const { data: expenseId, error } = await supabase.rpc("update_outing_expense", {
    p_expense_id: parsed.data.expenseId,
    p_outing_id: parsed.data.outingId,
    p_description: parsed.data.description,
    p_amount_minor: totalMinor,
    p_category: null,
    p_expense_date: null,
    p_receipt_path: receiptUpload.path,
    p_notes: null,
    p_shares: shares.map((s) => ({
      user_id: s.userId,
      share_amount_minor: s.shareAmountMinor,
    })),
  });

  if (error || !expenseId) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not update expense.") };
  }

  scheduleMoneySummary(parsed.data.outingId);
  revalidatePath(`/outings/${parsed.data.outingId}`);
  return { ok: true, data: { expenseId }, message: "Expense updated." };
}

export async function splitOutingExpenseTotalAction(
  outingId: string,
): Promise<ActionResult<{ totalMinor: number; memberCount: number }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };
  if (!isValidUuid(outingId)) return { ok: false, error: "Invalid outing." };

  const supabase = await createClient();
  const group = await getOutingGroupContext(supabase, outingId);
  if (!group || group.memberIds.length === 0) {
    return { ok: false, error: "Could not find this outing's members." };
  }

  const { data: expenseRows, error: expenseError } = await supabase
    .from("outing_expenses")
    .select("amount_minor, currency_code")
    .eq("outing_id", outingId);
  if (expenseError) {
    return { ok: false, error: toSafeErrorMessage(expenseError, "Could not load expenses.") };
  }

  const totalMinor = (expenseRows ?? []).reduce((sum, row) => sum + Number(row.amount_minor), 0);
  if (totalMinor <= 0) {
    return { ok: false, error: "Add at least one expense before splitting." };
  }

  let shares;
  try {
    shares = splitEqual(totalMinor, group.memberIds);
  } catch {
    return { ok: false, error: "Could not calculate the equal split." };
  }

  const currencyCode = expenseRows?.[0]?.currency_code ?? group.currencyCode;
  const { data: savedOutingId, error } = await supabase.rpc("save_outing_expense_split", {
    p_outing_id: outingId,
    p_total_minor: totalMinor,
    p_shares: shares.map((s) => ({
      user_id: s.userId,
      share_amount_minor: s.shareAmountMinor,
    })),
    p_currency_code: currencyCode,
  });

  if (error || !savedOutingId) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not split the total.") };
  }

  scheduleMoneySummary(outingId);
  revalidatePath(`/outings/${outingId}`);
  return {
    ok: true,
    data: { totalMinor, memberCount: shares.length },
    message: "Total split equally.",
  };
}

export async function deleteExpenseAction(
  expenseId: string,
  outingId: string,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(expenseId) || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_expenses")
    .delete()
    .eq("id", expenseId)
    .eq("outing_id", outingId)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return {
      ok: false,
      error: "Only the person who recorded this expense or an outing admin can delete it.",
    };
  }

  scheduleMoneySummary(outingId);
  revalidatePath(`/outings/${outingId}`);
  return { ok: true, data: undefined, message: "Expense removed." };
}

export async function recordSettlementAction(input: {
  outingId: string;
  fromUserId: string;
  toUserId: string;
  amountMinor: number;
  currencyCode?: string;
  idempotencyKey: string;
  notes?: string;
}): Promise<ActionResult<{ settlementId: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };

  const parsed = recordSettlementSchema.safeParse({
    ...input,
    currencyCode: input.currencyCode ?? "INR",
  });
  if (!parsed.success) {
    return { ok: false, error: "Invalid settlement details." };
  }

  const supabase = await createClient();
  const { data: settlementId, error } = await supabase.rpc("record_outing_settlement", {
    p_outing_id: parsed.data.outingId,
    p_from_user_id: parsed.data.fromUserId,
    p_to_user_id: parsed.data.toUserId,
    p_amount_minor: parsed.data.amountMinor,
    p_currency_code: parsed.data.currencyCode,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_notes: parsed.data.notes ?? null,
  });

  if (error || !settlementId) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not record settlement.") };
  }

  scheduleMoneySummary(parsed.data.outingId);
  revalidatePath(`/outings/${parsed.data.outingId}`);
  return { ok: true, data: { settlementId }, message: "Settlement recorded." };
}

export async function voidSettlementAction(
  settlementId: string,
  outingId: string,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(settlementId) || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outing_settlements")
    .update({ status: "voided" })
    .eq("id", settlementId)
    .eq("outing_id", outingId)
    .eq("status", "settled")
    .select("id")
    .maybeSingle();

  if (error || !data) {
    return { ok: false, error: "Only involved members or outing admins can void a settlement." };
  }

  scheduleMoneySummary(outingId);
  revalidatePath(`/outings/${outingId}`);
  return { ok: true, data: undefined, message: "Settlement voided." };
}

export async function setGroupMoneySummaryEnabledAction(
  groupId: string,
  outingId: string,
  enabled: boolean,
): Promise<ActionResult<{ enabled: boolean }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Authentication required." };
  if (!isValidUuid(groupId) || !isValidUuid(outingId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_group_money_ai_summary_enabled", {
    p_group_id: groupId,
    p_enabled: enabled,
  });

  if (error) {
    return {
      ok: false,
      error: toSafeErrorMessage(
        error,
        "Only the group owner can change AI money summary settings.",
      ),
    };
  }

  if (data === true) {
    scheduleMoneySummary(outingId, { forceRetry: true });
  }

  revalidatePath(`/outings/${outingId}`);
  revalidatePath(`/groups/${groupId}`);
  return {
    ok: true,
    data: { enabled: Boolean(data) },
    message: data
      ? "AI money summaries enabled (using your key)."
      : "AI money summaries turned off.",
  };
}

export async function retryOutingMoneySummaryAction(
  outingId: string,
): Promise<ActionResult<{ outcome: string }>> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(outingId)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { data: isOwner } = await supabase.rpc("is_outing_owner", { p_outing_id: outingId });
  if (!isOwner) {
    return { ok: false, error: "Only the group owner can retry AI summaries." };
  }

  const res = await maybeGenerateOutingMoneySummary(outingId, { forceRetry: true });
  revalidatePath(`/outings/${outingId}`);

  if (res.outcome === "no_owner_key") {
    return {
      ok: false,
      error: "Save your Gemini or NVIDIA API key in AI Settings to generate summaries.",
    };
  }
  if (res.outcome === "disabled") {
    return { ok: false, error: "Enable AI money summaries first." };
  }
  if (res.outcome === "failed") {
    return {
      ok: false,
      error: "AI summary could not be generated right now. Money still works normally.",
    };
  }
  return { ok: true, data: { outcome: res.outcome }, message: "Summary updated." };
}
