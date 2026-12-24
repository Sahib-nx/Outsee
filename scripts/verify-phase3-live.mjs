/**
 * Live Phase 3 verification against the configured Supabase project.
 * Uses two temporary authenticated test accounts and cleans up all test data.
 * Reads .env.local in memory; never prints credential values.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnvLocal() {
  const filePath = path.resolve(process.cwd(), ".env.local");
  const result = {};
  if (!fs.existsSync(filePath)) return result;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (key && !(key in process.env)) result[key] = val;
  }
  return result;
}

const fileEnv = loadEnvLocal();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? fileEnv.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  fileEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  "";
const secretKey = process.env.SUPABASE_SECRET_KEY ?? fileEnv.SUPABASE_SECRET_KEY ?? "";

if (!url || !publishableKey || !secretKey) {
  console.error("Missing Supabase env values in .env.local");
  process.exit(1);
}

const results = [];
let failures = 0;
function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? ` | ${detail}` : ""}`);
}

function makeClient(key, withSession = false) {
  return createClient(url, key, {
    auth: { persistSession: withSession, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

const anon = makeClient(publishableKey);
const admin = makeClient(secretKey);
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const emailA = `outsee.phase3.a.${suffix}@example.com`;
const emailB = `outsee.phase3.b.${suffix}@example.com`;
const password = `Outsee!Phase3#${suffix}`;

let userA = null;
let userB = null;
let clientA = null;
let clientB = null;
let groupId = null;
let outingId = null;
const receiptPaths = [];

async function signUpAndClient(email, displayName) {
  const c = makeClient(publishableKey, true);
  const { data, error } = await c.auth.signUp({
    email,
    password,
    options: { data: { display_name: displayName } },
  });
  if (error) throw new Error(`signUp failed: ${error.message}`);
  let session = data.session;
  if (!session) {
    const signIn = await c.auth.signInWithPassword({ email, password });
    if (signIn.error) throw new Error(`signIn failed: ${signIn.error.message}`);
    session = signIn.data.session;
  }
  if (!session?.user?.id) throw new Error("No user id after signup");
  const { error: setErr } = await c.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });
  if (setErr) throw new Error(`setSession failed: ${setErr.message}`);
  return { id: session.user.id, client: c };
}

function _expectError(res, label) {
  if (res.error) return true;
  record(`${label} (expected error)`, false, "operation unexpectedly succeeded");
  return false;
}

async function run() {
  console.log("=== Configuration ===");
  console.log("Project host:", new URL(url).host);
  console.log("Publishable key present:", publishableKey.length >= 20);
  console.log("Secret key present:", secretKey.length >= 20);

  // -------------------------------------------------------------------------
  // 1. Schema presence: buckets, tables, RPCs
  // -------------------------------------------------------------------------
  console.log("\n=== 1. Schema, Index & RPC Presence ===");

  const openApiRes = await fetch(`${url}/rest/v1/`, {
    headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` },
  });
  let openApi = null;
  try {
    openApi = await openApiRes.json();
  } catch {
    // ignore
  }
  const openApiPaths = openApi?.paths ? Object.keys(openApi.paths) : [];
  record(
    "PostgREST schema endpoint reachable",
    openApiRes.status === 200,
    `HTTP ${openApiRes.status}`,
  );

  const phase3Tables = [
    "outing_checklists",
    "outing_checklist_items",
    "outing_equipment_items",
    "outing_food_items",
    "outing_tasks",
    "outing_task_assignees",
    "outing_expenses",
    "outing_expense_payers",
    "outing_expense_shares",
    "outing_settlements",
  ];
  for (const table of phase3Tables) {
    const res = await admin.from(table).select("*").limit(0);
    record(`Table exists: ${table}`, !res.error, res.error ? res.error.message : "OK");
  }

  const rpcNames = [
    "is_outing_member",
    "is_outing_admin",
    "record_outing_expense",
    "record_outing_settlement",
  ];
  for (const rpc of rpcNames) {
    const hasPath = openApiPaths.some((p) => p === `/rpc/${rpc}` || p.endsWith(`/rpc/${rpc}`));
    record(`RPC exposed: ${rpc}`, hasPath, hasPath ? "in OpenAPI" : "not in OpenAPI paths");
  }

  const { data: buckets, error: bucketErr } = await admin.storage.listBuckets();
  const receiptsBucket = (buckets ?? []).find((b) => b.id === "receipts");
  record(
    "Private receipts bucket exists with 5 MB limit and allowed MIME types",
    !bucketErr &&
      receiptsBucket?.public === false &&
      receiptsBucket?.file_size_limit === 5242880 &&
      ["image/jpeg", "image/png", "image/webp", "application/pdf"].every((m) =>
        (receiptsBucket?.allowed_mime_types ?? []).includes(m),
      ),
    receiptsBucket
      ? `public=${receiptsBucket.public}, limit=${receiptsBucket.file_size_limit}`
      : (bucketErr?.message ?? "missing"),
  );

  // Anon cannot read any Phase 3 table (RLS active)
  let anonBlocked = 0;
  for (const table of phase3Tables) {
    const res = await anon.from(table).select("*").limit(1);
    if (res.error || (Array.isArray(res.data) && res.data.length === 0)) anonBlocked += 1;
  }
  record(
    "Anon role cannot read any Phase 3 table row",
    anonBlocked === phase3Tables.length,
    `${anonBlocked}/10 blocked`,
  );

  // Anon cannot execute expense/settlement RPCs
  const anonExpenseRpc = await anon.rpc("record_outing_expense", {
    p_outing_id: "00000000-0000-0000-0000-000000000000",
    p_description: "anon probe",
    p_amount_minor: 100,
    p_currency_code: "INR",
    p_category: "other",
    p_split_method: "equal",
    p_expense_date: "2026-12-23",
    p_receipt_path: null,
    p_notes: null,
    p_payers: [],
    p_shares: [],
    p_client_request_id: null,
  });
  record(
    "Anon cannot execute record_outing_expense",
    Boolean(anonExpenseRpc.error),
    anonExpenseRpc.error?.code ?? "succeeded",
  );
  const anonSettlementRpc = await anon.rpc("record_outing_settlement", {
    p_outing_id: "00000000-0000-0000-0000-000000000000",
    p_from_user_id: "00000000-0000-0000-0000-000000000001",
    p_to_user_id: "00000000-0000-0000-0000-000000000002",
    p_amount_minor: 100,
    p_currency_code: "INR",
    p_idempotency_key: "anon-probe-key-0001",
    p_notes: null,
  });
  record(
    "Anon cannot execute record_outing_settlement",
    Boolean(anonSettlementRpc.error),
    anonSettlementRpc.error?.code ?? "succeeded",
  );

  // -------------------------------------------------------------------------
  // 2. Create two test accounts, group, and outing
  // -------------------------------------------------------------------------
  console.log("\n=== 2. Setup Two Accounts ===");
  const a = await signUpAndClient(emailA, "Phase3 Owner");
  userA = a.id;
  clientA = a.client;
  const b = await signUpAndClient(emailB, "Phase3 Member");
  userB = b.id;
  clientB = b.client;
  record("Created test account A (owner)", Boolean(userA));
  record("Created test account B (member)", Boolean(userB));

  const { data: group, error: groupErr } = await clientA.rpc("create_group_with_owner", {
    p_name: `Phase3 Verify ${suffix}`,
    p_description: "Temporary verification group",
    p_visibility: "private",
  });
  groupId = group?.id ?? null;
  record(
    "Account A creates group via RPC",
    !groupErr && Boolean(groupId),
    groupErr?.message ?? groupId,
  );

  const { error: inviteErr } = await clientA.rpc("invite_user_by_email", {
    p_group_id: groupId,
    p_email: emailB,
    p_role: "member",
    p_message: "Phase 3 verification",
  });
  record("Account A invites account B", !inviteErr, inviteErr?.message ?? "sent");

  const { data: invites, error: invReadErr } = await clientB
    .from("group_invitations")
    .select("id")
    .eq("group_id", groupId)
    .eq("status", "pending");
  const invitationId = invites?.[0]?.id;
  record(
    "Account B can read its pending invitation",
    !invReadErr && Boolean(invitationId),
    invReadErr?.message ?? "",
  );

  if (invitationId) {
    const { error: acceptErr } = await clientB.rpc("respond_to_group_invitation", {
      p_invitation_id: invitationId,
      p_accept: true,
    });
    record("Account B accepts invitation", !acceptErr, acceptErr?.message ?? "accepted");
  }

  const { data: outing, error: outingErr } = await clientA
    .from("outings")
    .insert({
      group_id: groupId,
      created_by: userA,
      title: `Phase 3 Verification Outing ${suffix}`,
      description: "Temporary live verification outing",
      activity_type: "trekking",
      proposed_date: "2027-01-15",
      end_date: "2027-01-16",
      destination_name: "Test Ridge",
    })
    .select("id")
    .single();
  outingId = outing?.id ?? null;
  record(
    "Account A creates outing",
    !outingErr && Boolean(outingId),
    outingErr?.message ?? outingId,
  );
  if (!outingId) throw new Error("Cannot continue without an outing");

  // Non-member check using an authenticated-but-unrelated third probe is unavailable with 2 accounts;
  // anon checks above cover unauthenticated isolation. B is a group member and must have access.

  // -------------------------------------------------------------------------
  // 3. Checklists
  // -------------------------------------------------------------------------
  console.log("\n=== 3. Checklists ===");
  const { data: checklist, error: clErr } = await clientA
    .from("outing_checklists")
    .insert({
      outing_id: outingId,
      title: "Trekking Essentials",
      description: "Core gear checklist",
      source_template: "trekking",
      created_by: userA,
    })
    .select("id")
    .single();
  const checklistId = checklist?.id;
  record("A creates checklist", !clErr && Boolean(checklistId), clErr?.message ?? checklistId);

  const { error: itemErr } = await clientA.from("outing_checklist_items").insert([
    {
      checklist_id: checklistId,
      outing_id: outingId,
      label: "Headlamp",
      category: "safety",
      sort_order: 0,
      created_by: userA,
    },
    {
      checklist_id: checklistId,
      outing_id: outingId,
      label: "Water bottle",
      category: "essentials",
      sort_order: 1,
      created_by: userA,
    },
  ]);
  record("A adds checklist items", !itemErr, itemErr?.message ?? "2 items");

  const dupChecklistItem = await clientB.from("outing_checklist_items").insert({
    checklist_id: checklistId,
    outing_id: outingId,
    label: "  headlamp ",
    category: "safety",
    created_by: userB,
  });
  record(
    "Duplicate checklist label (case/space-insensitive) rejected by unique index",
    Boolean(dupChecklistItem.error),
    dupChecklistItem.error?.code ?? "unexpected success",
  );

  const reqId = `req-${suffix}`;
  const { error: cridErr1 } = await clientB.from("outing_checklist_items").insert({
    checklist_id: checklistId,
    outing_id: outingId,
    label: "Trail map",
    category: "documents",
    client_request_id: reqId,
    created_by: userB,
  });
  const cridErr2 = await clientA.from("outing_checklist_items").insert({
    checklist_id: checklistId,
    outing_id: outingId,
    label: "Another map",
    category: "documents",
    client_request_id: reqId,
    created_by: userA,
  });
  record(
    "client_request_id idempotency unique index enforced",
    !cridErr1 && Boolean(cridErr2.error),
    cridErr2.error?.code ?? "unexpected success",
  );

  const { data: bVisibleChecklists, error: clReadErr } = await clientB
    .from("outing_checklists")
    .select("id, outing_checklist_items(id, label, is_completed)")
    .eq("outing_id", outingId);
  record(
    "B (member) can read checklists and items",
    !clReadErr && (bVisibleChecklists?.length ?? 0) >= 1,
    clReadErr?.message ?? `${bVisibleChecklists?.length ?? 0} checklist(s)`,
  );

  const headlamp = (bVisibleChecklists?.[0]?.outing_checklist_items ?? []).find(
    (i) => i.label === "Headlamp",
  );
  const { data: toggled, error: toggleErr } = await clientB
    .from("outing_checklist_items")
    .update({ is_completed: true, completed_by: userB, completed_at: new Date().toISOString() })
    .eq("id", headlamp?.id)
    .select("id, is_completed, completed_by")
    .maybeSingle();
  record(
    "B can toggle checklist item and attribution is recorded",
    !toggleErr && toggled?.is_completed === true && toggled?.completed_by === userB,
    toggleErr?.message ?? JSON.stringify(toggled),
  );

  const bDeleteAItem = await clientB
    .from("outing_checklist_items")
    .delete()
    .eq("id", headlamp?.id)
    .select("id");
  record(
    "B (non-creator, non-admin) cannot delete A's checklist item",
    (bDeleteAItem.data?.length ?? 0) === 0,
    `deleted=${bDeleteAItem.data?.length ?? 0}`,
  );

  const { data: ownItem, error: ownItemErr } = await clientB
    .from("outing_checklist_items")
    .insert({
      checklist_id: checklistId,
      outing_id: outingId,
      label: "Snacks pack",
      category: "food",
      created_by: userB,
    })
    .select("id")
    .single();
  const aDeleteBItem = await clientA
    .from("outing_checklist_items")
    .delete()
    .eq("id", ownItem?.id)
    .select("id");
  record(
    "A (outing admin/owner) can delete B's checklist item",
    !ownItemErr && (aDeleteBItem.data?.length ?? 0) === 1,
    ownItemErr?.message ?? `deleted=${aDeleteBItem.data?.length ?? 0}`,
  );

  const delChecklist = await clientA
    .from("outing_checklists")
    .delete()
    .eq("id", checklistId)
    .select("id");
  record(
    "A can delete own checklist (cascades items)",
    (delChecklist.data?.length ?? 0) === 1,
    delChecklist.error?.message ?? `deleted=${delChecklist.data?.length ?? 0}`,
  );

  // -------------------------------------------------------------------------
  // 4. Equipment
  // -------------------------------------------------------------------------
  console.log("\n=== 4. Equipment ===");
  const { data: equip, error: eqErr } = await clientA
    .from("outing_equipment_items")
    .insert({
      outing_id: outingId,
      name: "Tent",
      quantity: 2,
      unit: "pcs",
      scope: "shared",
      status: "needed",
      is_essential: true,
      notes: "2-person dome tent",
      created_by: userA,
    })
    .select("id, status, assigned_to")
    .single();
  record("A adds equipment item", !eqErr && Boolean(equip?.id), eqErr?.message ?? equip?.id);

  const badQty = await clientA.from("outing_equipment_items").insert({
    outing_id: outingId,
    name: "Bad quantity",
    quantity: 0,
    created_by: userA,
  });
  record(
    "Equipment quantity check constraint enforced",
    Boolean(badQty.error),
    badQty.error?.code ?? "unexpected success",
  );

  const { data: eqUpdated, error: eqUpdErr } = await clientB
    .from("outing_equipment_items")
    .update({ status: "assigned", assigned_to: userB })
    .eq("id", equip?.id)
    .select("id, status, assigned_to")
    .maybeSingle();
  record(
    "B can assign/update equipment item",
    !eqUpdErr && eqUpdated?.status === "assigned" && eqUpdated?.assigned_to === userB,
    eqUpdErr?.message ?? JSON.stringify(eqUpdated),
  );

  const bDelEquip = await clientB
    .from("outing_equipment_items")
    .delete()
    .eq("id", equip?.id)
    .select("id");
  record(
    "B cannot delete A's equipment item",
    (bDelEquip.data?.length ?? 0) === 0,
    `deleted=${bDelEquip.data?.length ?? 0}`,
  );

  const { data: bEquip, error: bEquipErr } = await clientB
    .from("outing_equipment_items")
    .insert({ outing_id: outingId, name: "Stove", quantity: 1, scope: "shared", created_by: userB })
    .select("id")
    .single();
  const bDelOwnEquip = await clientB
    .from("outing_equipment_items")
    .delete()
    .eq("id", bEquip?.id)
    .select("id");
  record(
    "B can delete own equipment item",
    !bEquipErr && (bDelOwnEquip.data?.length ?? 0) === 1,
    bEquipErr?.message ?? "",
  );

  // -------------------------------------------------------------------------
  // 5. Food
  // -------------------------------------------------------------------------
  console.log("\n=== 5. Food & Supplies ===");
  const { data: food, error: foodErr } = await clientA
    .from("outing_food_items")
    .insert({
      outing_id: outingId,
      name: "Trail Mix",
      category: "snacks",
      quantity_label: "3 packs",
      dietary_notes: "Nut-free",
      assigned_to: userA,
      created_by: userA,
    })
    .select("id, is_purchased")
    .single();
  record("A adds food item", !foodErr && Boolean(food?.id), foodErr?.message ?? food?.id);

  const dupFood = await clientB.from("outing_food_items").insert({
    outing_id: outingId,
    name: "  trail mix ",
    category: "snacks",
    created_by: userB,
  });
  record(
    "Duplicate food name in same category rejected by unique index",
    Boolean(dupFood.error),
    dupFood.error?.code ?? "unexpected success",
  );

  const sameNameOtherCat = await clientB.from("outing_food_items").insert({
    outing_id: outingId,
    name: "Trail Mix",
    category: "supplies",
    created_by: userB,
  });
  record(
    "Same food name in different category allowed",
    !sameNameOtherCat.error,
    sameNameOtherCat.error?.message ?? "OK",
  );

  const { data: foodUpdated, error: foodUpdErr } = await clientB
    .from("outing_food_items")
    .update({ is_purchased: true, purchased_by: userB, purchased_at: new Date().toISOString() })
    .eq("id", food?.id)
    .select("id, is_purchased, purchased_by")
    .maybeSingle();
  record(
    "B can mark food purchased with attribution",
    !foodUpdErr && foodUpdated?.is_purchased === true && foodUpdated?.purchased_by === userB,
    foodUpdErr?.message ?? JSON.stringify(foodUpdated),
  );

  const bDelFood = await clientB.from("outing_food_items").delete().eq("id", food?.id).select("id");
  record(
    "B cannot delete A's food item",
    (bDelFood.data?.length ?? 0) === 0,
    `deleted=${bDelFood.data?.length ?? 0}`,
  );

  // -------------------------------------------------------------------------
  // 6. Tasks & assignees
  // -------------------------------------------------------------------------
  console.log("\n=== 6. Tasks ===");
  const { data: task1, error: taskErr } = await clientA
    .from("outing_tasks")
    .insert({
      outing_id: outingId,
      title: "Book permits",
      description: "Forest entry permits",
      priority: "high",
      status: "pending",
      due_date: "2027-01-10",
      created_by: userA,
    })
    .select("id")
    .single();
  record("A creates task", !taskErr && Boolean(task1?.id), taskErr?.message ?? task1?.id);

  const { error: assignErr } = await clientA.from("outing_task_assignees").insert([
    { task_id: task1?.id, outing_id: outingId, user_id: userA },
    { task_id: task1?.id, outing_id: outingId, user_id: userB },
  ]);
  record("A assigns A and B to task", !assignErr, assignErr?.message ?? "assigned");

  const dupAssignee = await clientA.from("outing_task_assignees").insert({
    task_id: task1?.id,
    outing_id: outingId,
    user_id: userB,
  });
  record(
    "Duplicate task assignee rejected by unique constraint",
    Boolean(dupAssignee.error),
    dupAssignee.error?.code ?? "unexpected success",
  );

  const { data: taskUpd, error: taskUpdErr } = await clientB
    .from("outing_tasks")
    .update({ status: "in_progress" })
    .eq("id", task1?.id)
    .select("id, status")
    .maybeSingle();
  record(
    "B (assignee) can update assigned task",
    !taskUpdErr && taskUpd?.status === "in_progress",
    taskUpdErr?.message ?? JSON.stringify(taskUpd),
  );

  const bDelTask = await clientB.from("outing_tasks").delete().eq("id", task1?.id).select("id");
  record(
    "B (assignee, non-creator) cannot delete task",
    (bDelTask.data?.length ?? 0) === 0,
    `deleted=${bDelTask.data?.length ?? 0}`,
  );

  const { data: task2, error: task2Err } = await clientA
    .from("outing_tasks")
    .insert({ outing_id: outingId, title: "Only A assigned", priority: "low", created_by: userA })
    .select("id")
    .single();
  await clientA
    .from("outing_task_assignees")
    .insert({ task_id: task2?.id, outing_id: outingId, user_id: userA });
  const bUpdateUnassigned = await clientB
    .from("outing_tasks")
    .update({ status: "completed" })
    .eq("id", task2?.id)
    .select("id");
  record(
    "B (non-assignee) cannot update unassigned task",
    !task2Err && (bUpdateUnassigned.data?.length ?? 0) === 0,
    `updated=${bUpdateUnassigned.data?.length ?? 0}`,
  );

  const { data: bTask, error: bTaskErr } = await clientB
    .from("outing_tasks")
    .insert({ outing_id: outingId, title: "B's own task", priority: "medium", created_by: userB })
    .select("id")
    .single();
  const bSelfAssign = await clientB
    .from("outing_task_assignees")
    .insert({ task_id: bTask?.id, outing_id: outingId, user_id: userA })
    .select("id");
  record(
    "B (task creator) can assign members to own task",
    !bTaskErr && !bSelfAssign.error && (bSelfAssign.data?.length ?? 0) === 1,
    bSelfAssign.error?.message ?? "OK",
  );
  const bAssignOnATask = await clientB
    .from("outing_task_assignees")
    .insert({ task_id: task2?.id, outing_id: outingId, user_id: userB });
  record(
    "B cannot assign members to A's task",
    Boolean(bAssignOnATask.error),
    bAssignOnATask.error?.code ?? "unexpected success",
  );

  const aDelBTask = await clientA.from("outing_tasks").delete().eq("id", bTask?.id).select("id");
  record(
    "A (admin) can delete B's task",
    (aDelBTask.data?.length ?? 0) === 1,
    `deleted=${aDelBTask.data?.length ?? 0}`,
  );

  // -------------------------------------------------------------------------
  // 7. Expenses & settlements (RPC + RLS)
  // -------------------------------------------------------------------------
  console.log("\n=== 7. Expenses & Settlements ===");
  const expenseRequestId = `exp-${suffix}`;
  const expenseRpcArgs = {
    p_outing_id: outingId,
    p_description: "Campsite and supplies",
    p_amount_minor: 300000,
    p_currency_code: "INR",
    p_category: "stay",
    p_split_method: "equal",
    p_expense_date: "2026-12-23",
    p_receipt_path: null,
    p_notes: "Canonical multi-payer equal split",
    p_payers: [
      { user_id: userA, amount_minor: 180000 },
      { user_id: userB, amount_minor: 120000 },
    ],
    p_shares: [
      { user_id: userA, share_amount_minor: 150000, percentage: null, is_included: true },
      { user_id: userB, share_amount_minor: 150000, percentage: null, is_included: true },
    ],
    p_client_request_id: expenseRequestId,
  };
  const { data: expenseId, error: expenseErr } = await clientA.rpc(
    "record_outing_expense",
    expenseRpcArgs,
  );
  record(
    "Multi-payer equal expense recorded via RPC",
    !expenseErr && Boolean(expenseId),
    expenseErr?.message ?? expenseId,
  );

  const { data: sameExpenseId, error: idemErr } = await clientA.rpc(
    "record_outing_expense",
    expenseRpcArgs,
  );
  record(
    "Expense client_request_id is idempotent (same ID returned)",
    !idemErr && sameExpenseId === expenseId,
    `same=${sameExpenseId === expenseId}`,
  );

  const badPayerSum = await clientA.rpc("record_outing_expense", {
    ...expenseRpcArgs,
    p_client_request_id: null,
    p_payers: [{ user_id: userA, amount_minor: 100000 }],
  });
  record(
    "RPC rejects payer sum != total",
    Boolean(badPayerSum.error),
    badPayerSum.error?.message ?? "unexpected success",
  );

  const badShareSum = await clientA.rpc("record_outing_expense", {
    ...expenseRpcArgs,
    p_client_request_id: null,
    p_shares: [
      { user_id: userA, share_amount_minor: 100000, percentage: null, is_included: true },
      { user_id: userB, share_amount_minor: 100000, percentage: null, is_included: true },
    ],
  });
  record(
    "RPC rejects share sum != total",
    Boolean(badShareSum.error),
    badShareSum.error?.message ?? "unexpected success",
  );

  const zeroAmount = await clientA.rpc("record_outing_expense", {
    ...expenseRpcArgs,
    p_client_request_id: null,
    p_amount_minor: 0,
  });
  record(
    "RPC rejects zero amount",
    Boolean(zeroAmount.error),
    zeroAmount.error?.message ?? "unexpected success",
  );

  const nonMemberShare = await clientA.rpc("record_outing_expense", {
    ...expenseRpcArgs,
    p_client_request_id: null,
    p_shares: [
      { user_id: userA, share_amount_minor: 150000, percentage: null, is_included: true },
      {
        user_id: "00000000-0000-0000-0000-000000000099",
        share_amount_minor: 150000,
        percentage: null,
        is_included: true,
      },
    ],
  });
  record(
    "RPC rejects non-group participant IDs",
    Boolean(nonMemberShare.error),
    nonMemberShare.error?.message ?? "unexpected success",
  );

  const directExpenseInsert = await clientB.from("outing_expenses").insert({
    outing_id: outingId,
    description: "Direct bypass attempt",
    amount_minor: 1000,
    created_by: userB,
  });
  record(
    "Direct expense insert blocked by RLS (must use RPC)",
    Boolean(directExpenseInsert.error),
    directExpenseInsert.error?.code ?? "unexpected success",
  );

  const directPayerInsert = await clientB.from("outing_expense_payers").insert({
    expense_id: expenseId,
    outing_id: outingId,
    user_id: userB,
    amount_minor: 100,
  });
  record(
    "Direct payer insert blocked by RLS",
    Boolean(directPayerInsert.error),
    directPayerInsert.error?.code ?? "unexpected success",
  );

  const directShareInsert = await clientB.from("outing_expense_shares").insert({
    expense_id: expenseId,
    outing_id: outingId,
    user_id: userB,
    share_amount_minor: 100,
  });
  record(
    "Direct share insert blocked by RLS",
    Boolean(directShareInsert.error),
    directShareInsert.error?.code ?? "unexpected success",
  );

  // Custom split expense, paid by B
  const { data: customExpenseId, error: customErr } = await clientB.rpc("record_outing_expense", {
    p_outing_id: outingId,
    p_description: "Fuel top-up",
    p_amount_minor: 50000,
    p_currency_code: "INR",
    p_category: "transport",
    p_split_method: "custom",
    p_expense_date: "2026-12-23",
    p_receipt_path: null,
    p_notes: null,
    p_payers: [{ user_id: userB, amount_minor: 50000 }],
    p_shares: [
      { user_id: userA, share_amount_minor: 20000, percentage: null, is_included: true },
      { user_id: userB, share_amount_minor: 30000, percentage: null, is_included: true },
    ],
    p_client_request_id: `custom-${suffix}`,
  });
  record(
    "B records custom-split expense paid solely by B",
    !customErr && Boolean(customExpenseId),
    customErr?.message ?? customExpenseId,
  );

  // Percentage split expense
  const { data: pctExpenseId, error: pctErr } = await clientA.rpc("record_outing_expense", {
    p_outing_id: outingId,
    p_description: "Snacks contribution",
    p_amount_minor: 10000,
    p_currency_code: "INR",
    p_category: "food",
    p_split_method: "percentage",
    p_expense_date: "2026-12-23",
    p_receipt_path: null,
    p_notes: null,
    p_payers: [{ user_id: userA, amount_minor: 10000 }],
    p_shares: [
      { user_id: userA, share_amount_minor: 3333, percentage: 33.33, is_included: true },
      { user_id: userB, share_amount_minor: 6667, percentage: 66.67, is_included: true },
    ],
    p_client_request_id: `pct-${suffix}`,
  });
  record(
    "Percentage-split expense recorded via RPC",
    !pctErr && Boolean(pctExpenseId),
    pctErr?.message ?? pctExpenseId,
  );

  // Read back persisted expense data as B and verify sums
  const [expRead, payersRead, sharesRead] = await Promise.all([
    clientB
      .from("outing_expenses")
      .select("id, amount_minor, split_method, created_by")
      .eq("outing_id", outingId),
    clientB
      .from("outing_expense_payers")
      .select("expense_id, user_id, amount_minor")
      .eq("outing_id", outingId),
    clientB
      .from("outing_expense_shares")
      .select("expense_id, user_id, share_amount_minor, percentage, is_included")
      .eq("outing_id", outingId),
  ]);
  record(
    "B can read expenses, payers, and shares",
    !expRead.error && !payersRead.error && !sharesRead.error && (expRead.data?.length ?? 0) === 3,
    `${expRead.data?.length ?? 0} expenses`,
  );

  let balanced = true;
  for (const exp of expRead.data ?? []) {
    const pSum = (payersRead.data ?? [])
      .filter((p) => p.expense_id === exp.id)
      .reduce((s, p) => s + Number(p.amount_minor), 0);
    const sSum = (sharesRead.data ?? [])
      .filter((s) => s.expense_id === exp.id)
      .reduce((s, x) => s + Number(x.share_amount_minor), 0);
    if (pSum !== Number(exp.amount_minor) || sSum !== Number(exp.amount_minor)) balanced = false;
  }
  record(
    "Every persisted expense is balanced (payers == shares == amount)",
    balanced,
    `${expRead.data?.length ?? 0} checked`,
  );

  // Balance calculation check against canonical example (2 users)
  // Total: 300000 (A paid 180000, B paid 120000, equal 150000 each)
  //        custom 50000 (B paid 50000; A share 20000, B share 30000)
  //        pct 10000 (A paid 10000; A share 3333, B share 6667)
  // Net before settlements: A = 190000 - 173333 = +16667; B = 170000 - 186667 = -16667
  let paidA = 0,
    paidB = 0,
    shareA = 0,
    shareB = 0;
  for (const p of payersRead.data ?? []) {
    if (p.user_id === userA) paidA += Number(p.amount_minor);
    if (p.user_id === userB) paidB += Number(p.amount_minor);
  }
  for (const s of sharesRead.data ?? []) {
    if (s.user_id === userA) shareA += Number(s.share_amount_minor);
    if (s.user_id === userB) shareB += Number(s.share_amount_minor);
  }
  const netA = paidA - shareA;
  const netB = paidB - shareB;
  record(
    "Computed live balances match expected (A +16667, B -16667 minor)",
    netA === 16667 && netB === -16667 && netA + netB === 0,
    `A=${netA}, B=${netB}`,
  );

  // Settlement RPC
  const settlementKey = `settle-${suffix}`;
  const settlementArgs = {
    p_outing_id: outingId,
    p_from_user_id: userB,
    p_to_user_id: userA,
    p_amount_minor: 16667,
    p_currency_code: "INR",
    p_idempotency_key: settlementKey,
    p_notes: "Final settlement",
  };
  const { data: settlementId, error: settleErr } = await clientB.rpc(
    "record_outing_settlement",
    settlementArgs,
  );
  record(
    "B (involved member) records settlement via RPC",
    !settleErr && Boolean(settlementId),
    settleErr?.message ?? settlementId,
  );

  const { data: dupSettlementId, error: dupSettleErr } = await clientB.rpc(
    "record_outing_settlement",
    settlementArgs,
  );
  record(
    "Settlement idempotency key returns same ID",
    !dupSettleErr && dupSettlementId === settlementId,
    `same=${dupSettlementId === settlementId}`,
  );

  const selfSettlement = await clientA.rpc("record_outing_settlement", {
    ...settlementArgs,
    p_from_user_id: userA,
    p_to_user_id: userA,
    p_idempotency_key: `self-${suffix}`,
  });
  record(
    "RPC rejects settlement to self",
    Boolean(selfSettlement.error),
    selfSettlement.error?.message ?? "unexpected success",
  );

  const zeroSettle = await clientA.rpc("record_outing_settlement", {
    ...settlementArgs,
    p_amount_minor: 0,
    p_idempotency_key: `zero-${suffix}`,
  });
  record(
    "RPC rejects zero settlement amount",
    Boolean(zeroSettle.error),
    zeroSettle.error?.message ?? "unexpected success",
  );

  const anonSettleOnOuting = await anon.rpc("record_outing_settlement", settlementArgs);
  record(
    "Anon cannot record settlement on real outing",
    Boolean(anonSettleOnOuting.error),
    anonSettleOnOuting.error?.code ?? "unexpected success",
  );

  // Void settlement as involved member B
  const { data: voided, error: voidErr } = await clientB
    .from("outing_settlements")
    .update({ status: "voided" })
    .eq("id", settlementId)
    .eq("status", "settled")
    .select("id, status")
    .maybeSingle();
  record(
    "Involved member B can void settlement",
    !voidErr && voided?.status === "voided",
    voidErr?.message ?? JSON.stringify(voided),
  );

  const voidAgain = await clientB
    .from("outing_settlements")
    .update({ status: "voided" })
    .eq("id", settlementId)
    .eq("status", "settled")
    .select("id");
  record(
    "Voided settlement cannot be voided again",
    (voidAgain.data?.length ?? 0) === 0,
    `updated=${voidAgain.data?.length ?? 0}`,
  );

  // Expense deletion permissions
  const bDelAExpense = await clientB
    .from("outing_expenses")
    .delete()
    .eq("id", expenseId)
    .select("id");
  record(
    "B (non-creator, non-admin) cannot delete A's expense",
    (bDelAExpense.data?.length ?? 0) === 0,
    `deleted=${bDelAExpense.data?.length ?? 0}`,
  );

  const aDelBExpense = await clientA
    .from("outing_expenses")
    .delete()
    .eq("id", customExpenseId)
    .select("id");
  const orphanPayers = await admin
    .from("outing_expense_payers")
    .select("id")
    .eq("expense_id", customExpenseId);
  const orphanShares = await admin
    .from("outing_expense_shares")
    .select("id")
    .eq("expense_id", customExpenseId);
  record(
    "A (admin) can delete B's expense and cascade payers/shares",
    (aDelBExpense.data?.length ?? 0) === 1 &&
      (orphanPayers.data?.length ?? 0) === 0 &&
      (orphanShares.data?.length ?? 0) === 0,
    `deleted=${aDelBExpense.data?.length ?? 0}, payers=${orphanPayers.data?.length ?? 0}, shares=${orphanShares.data?.length ?? 0}`,
  );

  // -------------------------------------------------------------------------
  // 8. Private receipt uploads & signed URLs
  // -------------------------------------------------------------------------
  console.log("\n=== 8. Receipts Storage ===");
  const receiptPath = `${outingId}/${Date.now()}-receipt.png`;
  receiptPaths.push(receiptPath);
  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82,
  ]);
  const { error: uploadErr } = await clientA.storage
    .from("receipts")
    .upload(receiptPath, pngBytes, { contentType: "image/png", upsert: false });
  record(
    "A uploads private receipt PNG",
    !uploadErr,
    uploadErr?.message ?? receiptPath.replace(outingId, "<outing>"),
  );

  const { data: expenseWithReceipt, error: receiptExpErr } = await clientA.rpc(
    "record_outing_expense",
    {
      p_outing_id: outingId,
      p_description: "Receipt-linked expense",
      p_amount_minor: 2500,
      p_currency_code: "INR",
      p_category: "gear",
      p_split_method: "equal",
      p_expense_date: "2026-12-23",
      p_receipt_path: receiptPath,
      p_notes: null,
      p_payers: [{ user_id: userA, amount_minor: 2500 }],
      p_shares: [
        { user_id: userA, share_amount_minor: 1250, percentage: null, is_included: true },
        { user_id: userB, share_amount_minor: 1250, percentage: null, is_included: true },
      ],
      p_client_request_id: `receipt-${suffix}`,
    },
  );
  record(
    "Expense recorded with receipt_path",
    !receiptExpErr && Boolean(expenseWithReceipt),
    receiptExpErr?.message ?? expenseWithReceipt,
  );

  const { data: signedA, error: signAErr } = await clientA.storage
    .from("receipts")
    .createSignedUrl(receiptPath, 900);
  let signedFetchStatus = 0;
  if (signedA?.signedUrl) {
    const fetchRes = await fetch(signedA.signedUrl);
    signedFetchStatus = fetchRes.status;
  }
  record(
    "A can create signed URL and download receipt",
    !signAErr && signedFetchStatus === 200,
    signAErr?.message ?? `HTTP ${signedFetchStatus}`,
  );

  const { data: signedB, error: signBErr } = await clientB.storage
    .from("receipts")
    .createSignedUrl(receiptPath, 900);
  let signedBFetchStatus = 0;
  if (signedB?.signedUrl) {
    const fetchRes = await fetch(signedB.signedUrl);
    signedBFetchStatus = fetchRes.status;
  }
  record(
    "B (member) can create signed URL and download receipt",
    !signBErr && signedBFetchStatus === 200,
    signBErr?.message ?? `HTTP ${signedBFetchStatus}`,
  );

  const publicUrl = clientA.storage.from("receipts").getPublicUrl(receiptPath).data.publicUrl;
  const publicFetch = await fetch(publicUrl);
  record(
    "Public URL does not expose private receipt",
    publicFetch.status !== 200,
    `HTTP ${publicFetch.status}`,
  );

  const { error: anonSignErr } = await anon.storage
    .from("receipts")
    .createSignedUrl(receiptPath, 60);
  record(
    "Anon cannot create signed URL for receipt",
    Boolean(anonSignErr),
    anonSignErr?.message ?? "unexpected success",
  );

  const anonUpload = await anon.storage
    .from("receipts")
    .upload(`${outingId}/anon-${Date.now()}.png`, pngBytes, { contentType: "image/png" });
  record(
    "Anon cannot upload to receipts bucket",
    Boolean(anonUpload.error),
    anonUpload.error?.message ?? "unexpected success",
  );

  const badMimeUpload = await clientA.storage
    .from("receipts")
    .upload(`${outingId}/bad-${Date.now()}.txt`, new Blob(["not allowed"]), {
      contentType: "text/plain",
    });
  record(
    "Bucket rejects disallowed MIME type (text/plain)",
    Boolean(badMimeUpload.error),
    badMimeUpload.error?.message ?? "unexpected success",
  );

  const bDeleteReceipt = await clientB.storage.from("receipts").remove([receiptPath]);
  const afterBDelete = await admin.storage.from("receipts").list(outingId);
  const stillThere = (afterBDelete.data ?? []).some((f) => `${outingId}/${f.name}` === receiptPath);
  record(
    "B (non-admin) cannot delete receipt object",
    stillThere || Boolean(bDeleteReceipt.error),
    `present=${stillThere}`,
  );

  const aDeleteReceipt = await clientA.storage.from("receipts").remove([receiptPath]);
  record(
    "A (outing admin) can delete receipt object",
    !aDeleteReceipt.error && (aDeleteReceipt.data?.length ?? 0) === 1,
    aDeleteReceipt.error?.message ?? "removed",
  );
  if ((aDeleteReceipt.data?.length ?? 0) === 1)
    receiptPaths.splice(receiptPaths.indexOf(receiptPath), 1);

  // -------------------------------------------------------------------------
  // 9. Self-assertions from Phase 3 migration audit (policies & indexes present in SQL)
  // -------------------------------------------------------------------------
  console.log("\n=== 9. Migration SQL Audit (indexes & policies) ===");
  const p3sql = fs.readFileSync(
    path.resolve(
      process.cwd(),
      "supabase/migrations/20261224000001_phase3_planning_and_expenses.sql",
    ),
    "utf8",
  );
  const expectedPolicies = [
    "checklists_select_member",
    "checklists_insert_member",
    "checklists_update_creator_or_admin",
    "checklists_delete_creator_or_admin",
    "checklist_items_select_member",
    "checklist_items_insert_member",
    "checklist_items_update_member",
    "checklist_items_delete_creator_or_admin",
    "equipment_select_member",
    "equipment_insert_member",
    "equipment_update_member",
    "equipment_delete_creator_or_admin",
    "food_select_member",
    "food_insert_member",
    "food_update_member",
    "food_delete_creator_or_admin",
    "tasks_select_member",
    "tasks_insert_member",
    "tasks_update_assignee_or_admin",
    "tasks_delete_creator_or_admin",
    "task_assignees_select_member",
    "task_assignees_insert_creator_or_admin",
    "task_assignees_delete_creator_or_admin_or_self",
    "expenses_select_member",
    "expenses_delete_creator_or_admin",
    "expense_payers_select_member",
    "expense_shares_select_member",
    "settlements_select_member",
    "settlements_void_actor_or_admin",
  ];
  const missingPolicies = expectedPolicies.filter((p) => !p3sql.includes(`create policy "${p}"`));
  record(
    "All 29 Phase 3 RLS policies declared in migration",
    missingPolicies.length === 0,
    missingPolicies.length ? `missing: ${missingPolicies.join(", ")}` : "29/29",
  );

  const expectedIndexes = [
    "idx_checklist_items_unique_label",
    "idx_outing_checklists_outing",
    "idx_outing_checklist_items_checklist",
    "idx_outing_checklist_items_outing",
    "idx_outing_equipment_outing_status",
    "idx_outing_equipment_assignee",
    "idx_outing_food_unique_item",
    "idx_outing_food_outing_cat",
    "idx_outing_tasks_outing_status",
    "idx_outing_task_assignees_user",
    "idx_outing_task_assignees_task",
    "idx_outing_expenses_outing_date",
    "idx_outing_expense_payers_expense",
    "idx_outing_expense_payers_user",
    "idx_outing_expense_shares_expense",
    "idx_outing_expense_shares_user",
    "idx_outing_settlements_outing",
  ];
  const missingIndexes = expectedIndexes.filter(
    (i) => !p3sql.includes(`create index ${i}`) && !p3sql.includes(`create unique index ${i}`),
  );
  record(
    "All 17 Phase 3 indexes declared in migration",
    missingIndexes.length === 0,
    missingIndexes.length ? `missing: ${missingIndexes.join(", ")}` : "17/17",
  );

  const receiptsSql = fs.readFileSync(
    path.resolve(process.cwd(), "supabase/migrations/20261224000002_storage_receipts.sql"),
    "utf8",
  );
  const receiptPolicies = [
    "receipts_member_read",
    "receipts_member_insert",
    "receipts_admin_delete",
  ];
  const missingReceiptPolicies = receiptPolicies.filter(
    (p) => !receiptsSql.includes(`create policy "${p}"`),
  );
  record(
    "All 3 receipts storage policies declared in migration",
    missingReceiptPolicies.length === 0,
    missingReceiptPolicies.join(", ") || "3/3",
  );
}

async function cleanup() {
  console.log("\n=== Cleanup ===");
  try {
    if (receiptPaths.length > 0) {
      await admin.storage.from("receipts").remove(receiptPaths);
    }
    if (outingId) {
      const listed = await admin.storage.from("receipts").list(outingId);
      if ((listed.data ?? []).length > 0) {
        await admin.storage
          .from("receipts")
          .remove((listed.data ?? []).map((f) => `${outingId}/${f.name}`));
      }
    }
    if (groupId) {
      const { error } = await admin.from("groups").delete().eq("id", groupId);
      console.log("Test group deleted:", !error, error?.message ?? "");
    }
    for (const uid of [userA, userB]) {
      if (!uid) continue;
      const { error } = await admin.auth.admin.deleteUser(uid);
      console.log("Test account deleted:", !error, error?.message ?? "");
    }
  } catch (err) {
    console.error("Cleanup error:", err.message);
  }
}

run()
  .catch((err) => {
    console.error("Verification aborted:", err.message);
    failures += 1;
  })
  .finally(async () => {
    await cleanup();
    console.log("\n=== Summary ===");
    console.log(`Total checks: ${results.length}`);
    console.log(`Passed: ${results.filter((r) => r.ok).length}`);
    console.log(`Failed: ${results.filter((r) => !r.ok).length}`);
    if (failures > 0) {
      console.log("\nFailed checks:");
      for (const r of results.filter((x) => !x.ok)) console.log(`- ${r.name}: ${r.detail}`);
      process.exitCode = 1;
    }
  });
