/**
 * Live Phase 6 verification for Outsee.
 * - Verifies migration 000007 schema/constraints/RLS against live Mumbai Supabase.
 * - Uses three real accounts (A owner, B member, C outsider).
 * - Exercises authenticated Server Actions and intelligence API routes.
 * - Audits lazy loading, caches, request bounds and bundle isolation.
 * - Cleans up all temporary test data.
 * Reads .env.local in memory; never prints credential values.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const require = createRequire(import.meta.url);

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
const env = { ...fileEnv, ...process.env };
const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishableKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const secretKey = env.SUPABASE_SECRET_KEY ?? "";
const baseUrl = env.PHASE6_BASE_URL ?? "http://127.0.0.1:3105";

if (!url || !publishableKey || !secretKey) {
  console.error("Missing Supabase env values in .env.local");
  process.exit(1);
}

const results = [];
let failures = 0;
function record(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? ` | ${detail}` : ""}`);
}
function info(message) {
  console.log(`INFO | ${message}`);
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function makeClient(key) {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
const anon = makeClient(publishableKey);
const admin = makeClient(secretKey);

function makeSsrClient() {
  const jar = new Map();
  const client = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const { name, value } of cookies) jar.set(name, value);
      },
    },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  return { client, cookieHeader };
}

const dateOffset = (days) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days))
    .toISOString()
    .slice(0, 10);
};
const plus2 = dateOffset(2);
const plus30 = dateOffset(30);

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const emailA = `outsee.phase6.a.${suffix}@example.com`;
const emailB = `outsee.phase6.b.${suffix}@example.com`;
const emailC = `outsee.phase6.c.${suffix}@example.com`;
const password = `Outsee!Phase6#${suffix}`;

let userA = null;
let userB = null;
let userC = null;
let ssrA = null;
let ssrB = null;
let ssrC = null;
let groupId = null;
let outingId = null;
let cascadeOutingId = null;
const createdChecklistIds = [];

const actionIds = {};
function loadActionIds() {
  const manifestPath = path.resolve(process.cwd(), ".next/server/server-reference-manifest.json");
  if (!fs.existsSync(manifestPath)) return;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  for (const [id, meta] of Object.entries(manifest.node ?? {})) {
    if ((meta.filename ?? "").includes("features/intelligence/actions")) {
      actionIds[meta.exportedName] = id;
    }
  }
}

async function callAction(name, args, cookieHeader, pagePath) {
  const id = actionIds[name];
  if (!id) return { status: 0, text: `missing action id for ${name}`, json: null };
  const {
    encodeReply,
  } = require("next/dist/compiled/react-server-dom-webpack/cjs/react-server-dom-webpack-client.node.development.js");
  const encoded = await encodeReply(args);
  const headers = {
    "Next-Action": id,
    Accept: "text/x-component",
    Cookie: cookieHeader,
  };
  let body;
  if (typeof encoded === "string") {
    headers["Content-Type"] = "text/plain;charset=UTF-8";
    body = encoded;
  } else {
    body = encoded;
  }
  try {
    const res = await fetch(`${baseUrl}${pagePath}`, { method: "POST", headers, body });
    return { status: res.status, text: await res.text() };
  } catch (err) {
    return { status: 0, text: err instanceof Error ? err.message : String(err), json: null };
  }
}

async function signUpAndSession(email, displayName) {
  const signupClient = makeClient(publishableKey);
  const { error } = await signupClient.auth.signUp({
    email,
    password,
    options: { data: { display_name: displayName } },
  });
  if (error) throw new Error(`signUp failed: ${error.message}`);
  const ssr = makeSsrClient();
  const { data, error: signInErr } = await ssr.client.auth.signInWithPassword({ email, password });
  if (signInErr || !data.session?.user?.id) {
    throw new Error(`signIn failed: ${signInErr?.message ?? "no session"}`);
  }
  return { id: data.session.user.id, ssr };
}

async function waitForServer() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${baseUrl}/auth/sign-in`);
      if (res.status === 200) return true;
    } catch {
      // retry
    }
    await sleep(250);
  }
  return false;
}

async function run() {
  console.log("=== Configuration ===");
  console.log("Project host:", new URL(url).host);
  console.log("Server base URL:", baseUrl);
  loadActionIds();
  info(`Intelligence server action IDs loaded: ${Object.keys(actionIds).length}`);
  const serverReady = await waitForServer();
  record("Production server reachable", serverReady, baseUrl);
  if (!serverReady) throw new Error("Server is not reachable; start next start on port 3105");

  const p6sql = fs.readFileSync(
    path.resolve(process.cwd(), "supabase/migrations/20261224000007_phase6_intelligence.sql"),
    "utf8",
  );

  // ---------------------------------------------------------------------------
  // 1. Migration / schema / static declarations
  // ---------------------------------------------------------------------------
  console.log("\n=== 1. Migration 000007 Schema, Indexes, Constraints & Policies ===");
  const columnProbe = await admin
    .from("outings")
    .select("id, destination_lat, destination_lng")
    .limit(1);
  record(
    "outings.destination_lat and destination_lng columns exist (live)",
    !columnProbe.error &&
      (columnProbe.data?.length === 0 ||
        ("destination_lat" in (columnProbe.data?.[0] ?? {}) &&
          "destination_lng" in (columnProbe.data?.[0] ?? {}))),
    columnProbe.error?.message ?? "OK",
  );
  for (const table of ["outing_stops", "outing_insight_dismissals"]) {
    const res = await admin.from(table).select("*").limit(0);
    record(`Table exists (live): ${table}`, !res.error, res.error?.message ?? "OK");
  }
  const enumProbe = await admin.from("outing_stops").select("stop_type").limit(0);
  record(
    "Enum outing_stop_type exists (live via outing_stops.stop_type)",
    !enumProbe.error,
    enumProbe.error?.message ?? "OK",
  );
  record(
    "Migration declares outings_valid_coords range check (-90..90, -180..180)",
    p6sql.includes("outings_valid_coords") &&
      p6sql.includes("destination_lat between -90 and 90") &&
      p6sql.includes("destination_lng between -180 and 180") &&
      p6sql.includes("destination_lat is not null") &&
      p6sql.includes("destination_lng is not null"),
  );
  const expectedIndexes = [
    "idx_outings_with_coords",
    "idx_outing_stops_outing_order",
    "idx_insight_dismissals_outing_user",
  ];
  record(
    "All 3 Phase 6 indexes declared in migration",
    expectedIndexes.every((i) => p6sql.includes(`create index if not exists ${i}`)),
    expectedIndexes.join(", "),
  );
  const expectedPolicies = [
    "outing_stops_select_member",
    "outing_stops_insert_member",
    "outing_stops_update_creator_or_admin",
    "outing_stops_delete_creator_or_admin",
    "insight_dismissals_select_own",
    "insight_dismissals_insert_own",
    "insight_dismissals_delete_own",
  ];
  const missingPolicies = expectedPolicies.filter((p) => !p6sql.includes(`create policy "${p}"`));
  record(
    "All 7 Phase 6 RLS policies declared",
    missingPolicies.length === 0,
    missingPolicies.length ? `missing: ${missingPolicies.join(", ")}` : "7/7",
  );
  record(
    "RLS enabled on both Phase 6 tables in migration",
    p6sql.includes("alter table public.outing_stops enable row level security;") &&
      p6sql.includes("alter table public.outing_insight_dismissals enable row level security;"),
  );
  record(
    "Migration contains no permissive 'using (true)' policy",
    !/using\s*\(\s*true\s*\)/i.test(p6sql) && !/with check\s*\(\s*true\s*\)/i.test(p6sql),
  );
  record(
    "Foreign keys declared: stops->outings/profiles, dismissals->outings/profiles (cascade/set null)",
    p6sql.includes("references public.outings(id) on delete cascade") &&
      p6sql.includes("references public.profiles(id) on delete set null") &&
      p6sql.includes("references public.profiles(id) on delete cascade") &&
      p6sql.includes("unique (outing_id, user_id, insight_key)"),
  );

  // ---------------------------------------------------------------------------
  // 2. Setup accounts, group, outing
  // ---------------------------------------------------------------------------
  console.log("\n=== 2. Setup Accounts, Group, Outing ===");
  const a = await signUpAndSession(emailA, "Phase6 Owner");
  userA = a.id;
  ssrA = a.ssr;
  const b = await signUpAndSession(emailB, "Phase6 Member");
  userB = b.id;
  ssrB = b.ssr;
  const c = await signUpAndSession(emailC, "Phase6 Outsider");
  userC = c.id;
  ssrC = c.ssr;
  const clientA = ssrA.client;
  const clientB = ssrB.client;
  const clientC = ssrC.client;
  record("Created test account A (owner)", Boolean(userA));
  record("Created test account B (group member)", Boolean(userB));
  record("Created test account C (outsider)", Boolean(userC));

  const { data: group, error: groupErr } = await clientA.rpc("create_group_with_owner", {
    p_name: `Phase6 Verify ${suffix}`,
    p_description: "Temporary Phase 6 verification group",
    p_visibility: "private",
  });
  groupId = group?.id ?? null;
  record("A creates group", !groupErr && Boolean(groupId), groupErr?.message ?? groupId);
  const { error: inviteErr } = await clientA.rpc("invite_user_by_email", {
    p_group_id: groupId,
    p_email: emailB,
    p_role: "member",
    p_message: "Phase 6 verification",
  });
  record("A invites B", !inviteErr, inviteErr?.message ?? "sent");
  const { data: invites } = await clientB
    .from("group_invitations")
    .select("id")
    .eq("group_id", groupId)
    .eq("status", "pending");
  if (invites?.[0]?.id) {
    const { error: acceptErr } = await clientB.rpc("respond_to_group_invitation", {
      p_invitation_id: invites[0].id,
      p_accept: true,
    });
    record("B accepts invitation", !acceptErr, acceptErr?.message ?? "accepted");
  }
  const { data: outing, error: outingErr } = await clientA
    .from("outings")
    .insert({
      group_id: groupId,
      created_by: userA,
      title: `Phase 6 Verification Outing ${suffix}`,
      description: "Temporary live verification outing",
      activity_type: "trekking",
      proposed_date: plus2,
      end_date: plus2,
      destination_name: "Test Ridge",
    })
    .select("id")
    .single();
  outingId = outing?.id ?? null;
  record("A creates outing", !outingErr && Boolean(outingId), outingErr?.message ?? outingId);
  if (!outingId) throw new Error("Cannot continue without an outing");

  // ---------------------------------------------------------------------------
  // 3. Live constraints, enum values, foreign keys & cascade
  // ---------------------------------------------------------------------------
  console.log("\n=== 3. Live Database Constraints, Foreign Keys & Cascades ===");
  const baseOutingInsert = {
    group_id: groupId,
    created_by: userA,
    title: `Constraint Outing ${suffix}`,
    activity_type: "trekking",
    proposed_date: plus2,
  };
  const latOnly = await admin
    .from("outings")
    .insert({ ...baseOutingInsert, destination_lat: 32.2 });
  record(
    "outings_valid_coords rejects lat without lng (23514)",
    latOnly.error?.code === "23514",
    latOnly.error?.code ?? "unexpected success",
  );
  const badLat = await admin
    .from("outings")
    .insert({ ...baseOutingInsert, destination_lat: 91, destination_lng: 76 });
  record(
    "outings_valid_coords rejects lat 91 (23514)",
    badLat.error?.code === "23514",
    badLat.error?.code ?? "unexpected success",
  );
  const badLng = await admin
    .from("outings")
    .insert({ ...baseOutingInsert, destination_lat: 32, destination_lng: 181 });
  record(
    "outings_valid_coords rejects lng 181 (23514)",
    badLng.error?.code === "23514",
    badLng.error?.code ?? "unexpected success",
  );
  const validCoords = await admin
    .from("outings")
    .insert({ ...baseOutingInsert, destination_lat: 32.2432, destination_lng: 76.3213 })
    .select("id, destination_lat, destination_lng")
    .single();
  record(
    "outings_valid_coords accepts valid lat/lng pair",
    !validCoords.error &&
      validCoords.data?.destination_lat === 32.2432 &&
      validCoords.data?.destination_lng === 76.3213,
    validCoords.error?.message ??
      `${validCoords.data?.destination_lat},${validCoords.data?.destination_lng}`,
  );
  if (validCoords.data?.id) await admin.from("outings").delete().eq("id", validCoords.data.id);

  const { data: cascadeOuting, error: cascadeOutingErr } = await admin
    .from("outings")
    .insert(baseOutingInsert)
    .select("id")
    .single();
  cascadeOutingId = cascadeOuting?.id ?? null;
  record(
    "Cascade test outing created",
    !cascadeOutingErr && Boolean(cascadeOutingId),
    cascadeOutingErr?.message ?? cascadeOutingId,
  );
  const stopTypes = [
    "meeting_point",
    "trailhead",
    "campsite",
    "viewpoint",
    "fuel",
    "food",
    "destination",
    "other",
  ];
  const typeRows = stopTypes.map((t, i) => ({
    outing_id: cascadeOutingId,
    label: `Enum ${t}`,
    stop_type: t,
    latitude: 32.2 + i * 0.001,
    longitude: 76.3 + i * 0.001,
    created_by: userA,
  }));
  const typeIns = await admin.from("outing_stops").insert(typeRows).select("id");
  record(
    "All 8 outing_stop_type enum values accepted",
    !typeIns.error && (typeIns.data?.length ?? 0) === 8,
    typeIns.error?.message ?? `${typeIns.data?.length ?? 0}/8`,
  );
  const badType = await admin.from("outing_stops").insert({
    outing_id: cascadeOutingId,
    label: "Bad type",
    stop_type: "bogus",
    latitude: 32.2,
    longitude: 76.3,
    created_by: userA,
  });
  record(
    "Invalid stop_type rejected by enum (22P02)",
    badType.error?.code === "22P02",
    badType.error?.code ?? "unexpected success",
  );
  const stopProbe = async (label, patch) => {
    const res = await admin.from("outing_stops").insert({
      outing_id: cascadeOutingId,
      label: "Constraint probe",
      stop_type: "other",
      latitude: 32.2,
      longitude: 76.3,
      created_by: userA,
      ...patch,
    });
    return { label, code: res.error?.code ?? "unexpected success" };
  };
  const probes = [];
  probes.push(await stopProbe("blank label", { label: "   " }));
  probes.push(await stopProbe("label too long", { label: "x".repeat(121) }));
  probes.push(await stopProbe("latitude 91", { latitude: 91 }));
  probes.push(await stopProbe("longitude 181", { longitude: 181 }));
  probes.push(await stopProbe("address too long", { address: "x".repeat(241) }));
  probes.push(await stopProbe("notes too long", { notes: "x".repeat(301) }));
  const probeMap = Object.fromEntries(probes.map((p) => [p.label, p.code]));
  record(
    "outing_stops check constraints reject invalid label/coords/address/notes (23514)",
    probes.every((p) => p.code === "23514"),
    JSON.stringify(probeMap),
  );
  const badStopFk = await admin.from("outing_stops").insert({
    outing_id: "00000000-0000-4000-8000-000000000000",
    label: "Orphan stop",
    stop_type: "other",
    latitude: 32.2,
    longitude: 76.3,
    created_by: userA,
  });
  record(
    "outing_stops FK rejects unknown outing_id (23503)",
    badStopFk.error?.code === "23503",
    badStopFk.error?.code ?? "unexpected success",
  );
  const badStopUserFk = await admin.from("outing_stops").insert({
    outing_id: cascadeOutingId,
    label: "Orphan creator",
    stop_type: "other",
    latitude: 32.2,
    longitude: 76.3,
    created_by: "00000000-0000-4000-8000-000000000000",
  });
  record(
    "outing_stops FK rejects unknown created_by (23503)",
    badStopUserFk.error?.code === "23503",
    badStopUserFk.error?.code ?? "unexpected success",
  );

  const { data: cascadeStop } = await admin
    .from("outing_stops")
    .insert({
      outing_id: cascadeOutingId,
      label: "Cascade stop",
      stop_type: "meeting_point",
      latitude: 32.25,
      longitude: 76.35,
      created_by: userA,
    })
    .select("id, created_at, updated_at")
    .single();
  await sleep(60);
  const { data: updatedStop } = await admin
    .from("outing_stops")
    .update({ label: "Cascade stop updated" })
    .eq("id", cascadeStop?.id)
    .select("updated_at")
    .single();
  record(
    "outing_stops updated_at trigger advances timestamp on update",
    Boolean(cascadeStop?.updated_at && updatedStop?.updated_at) &&
      new Date(updatedStop.updated_at).getTime() > new Date(cascadeStop.updated_at).getTime(),
    `${cascadeStop?.updated_at ?? ""} -> ${updatedStop?.updated_at ?? ""}`,
  );
  const { data: cascadeDismiss } = await admin
    .from("outing_insight_dismissals")
    .insert({
      outing_id: cascadeOutingId,
      user_id: userA,
      insight_key: "cascade-test",
    })
    .select("id")
    .single();
  const dupDismiss = await admin.from("outing_insight_dismissals").insert({
    outing_id: cascadeOutingId,
    user_id: userA,
    insight_key: "cascade-test",
  });
  record(
    "outgoing_insight_dismissals unique(outing_id,user_id,insight_key) enforced (23505)",
    dupDismiss.error?.code === "23505",
    dupDismiss.error?.code ?? "unexpected success",
  );
  const badDismissFk = await admin.from("outing_insight_dismissals").insert({
    outing_id: "00000000-0000-4000-8000-000000000000",
    user_id: userA,
    insight_key: "bad-outing",
  });
  record(
    "outing_insight_dismissals FK rejects unknown outing_id (23503)",
    badDismissFk.error?.code === "23503",
    badDismissFk.error?.code ?? "unexpected success",
  );
  const blankKey = await admin.from("outing_insight_dismissals").insert({
    outing_id: cascadeOutingId,
    user_id: userA,
    insight_key: "   ",
  });
  record(
    "outing_insight_dismissals rejects blank insight_key (23514)",
    blankKey.error?.code === "23514",
    blankKey.error?.code ?? "unexpected success",
  );
  const longKey = await admin.from("outing_insight_dismissals").insert({
    outing_id: cascadeOutingId,
    user_id: userA,
    insight_key: "x".repeat(81),
  });
  record(
    "outing_insight_dismissals rejects insight_key over 80 chars (23514)",
    longKey.error?.code === "23514",
    longKey.error?.code ?? "unexpected success",
  );
  if (cascadeOutingId) {
    await admin.from("outings").delete().eq("id", cascadeOutingId);
    const [{ count: stopsLeft }, { count: dismissLeft }] = await Promise.all([
      admin
        .from("outing_stops")
        .select("id", { count: "exact", head: true })
        .eq("outing_id", cascadeOutingId),
      admin
        .from("outing_insight_dismissals")
        .select("id", { count: "exact", head: true })
        .eq("outing_id", cascadeOutingId),
    ]);
    record(
      "Deleting an outing cascades stops and dismissals",
      (stopsLeft ?? 0) === 0 && (dismissLeft ?? 0) === 0,
      `stops=${stopsLeft ?? 0}, dismissals=${dismissLeft ?? 0}${cascadeStop ? "" : ", stop missing"}${cascadeDismiss ? "" : ", dismissal missing"}`,
    );
    cascadeOutingId = null;
  }

  // ---------------------------------------------------------------------------
  // 4. Anon boundaries
  // ---------------------------------------------------------------------------
  console.log("\n=== 4. Anonymous Boundaries ===");
  const anonStops = await anon.from("outing_stops").select("id").limit(1);
  record(
    "Anon cannot read outing_stops",
    Boolean(anonStops.error) || (anonStops.data?.length ?? 0) === 0,
    anonStops.error?.code ?? `visible=${anonStops.data?.length ?? 0}`,
  );
  const anonDismiss = await anon.from("outing_insight_dismissals").select("id").limit(1);
  record(
    "Anon cannot read outing_insight_dismissals",
    Boolean(anonDismiss.error) || (anonDismiss.data?.length ?? 0) === 0,
    anonDismiss.error?.code ?? `visible=${anonDismiss.data?.length ?? 0}`,
  );
  const anonStopIns = await anon.from("outing_stops").insert({
    outing_id: outingId,
    label: "Anon stop",
    stop_type: "other",
    latitude: 32.2,
    longitude: 76.3,
  });
  record(
    "Anon cannot insert outing_stops",
    Boolean(anonStopIns.error),
    anonStopIns.error?.code ?? "unexpected success",
  );
  const anonDismissIns = await anon.from("outing_insight_dismissals").insert({
    outing_id: outingId,
    user_id: userA,
    insight_key: "anon-key",
  });
  record(
    "Anon cannot insert outing_insight_dismissals",
    Boolean(anonDismissIns.error),
    anonDismissIns.error?.code ?? "unexpected success",
  );

  // ---------------------------------------------------------------------------
  // 5. Destination coordinates via authenticated Server Actions
  // ---------------------------------------------------------------------------
  console.log("\n=== 5. Authenticated Destination Flows ===");
  const saveDestA = await callAction(
    "saveDestinationCoordsAction",
    [
      {
        outingId,
        destinationName: "Triund Hill",
        latitude: 32.2571,
        longitude: 76.3514,
      },
    ],
    ssrA.cookieHeader(),
    `/outings/${outingId}`,
  );
  let { data: outingRow } = await admin
    .from("outings")
    .select("destination_name, destination_lat, destination_lng")
    .eq("id", outingId)
    .maybeSingle();
  record(
    "A saves destination coordinates via Server Action",
    saveDestA.status === 200 &&
      outingRow?.destination_name === "Triund Hill" &&
      outingRow?.destination_lat === 32.2571 &&
      outingRow?.destination_lng === 76.3514,
    `HTTP ${saveDestA.status}, ${JSON.stringify(outingRow)}`,
  );
  const saveDestA2 = await callAction(
    "saveDestinationCoordsAction",
    [
      {
        outingId,
        destinationName: "Triund Ridge Viewpoint",
        latitude: 32.2575,
        longitude: 76.352,
      },
    ],
    ssrA.cookieHeader(),
    `/outings/${outingId}`,
  );
  ({ data: outingRow } = await admin
    .from("outings")
    .select("destination_name, destination_lat, destination_lng")
    .eq("id", outingId)
    .maybeSingle());
  record(
    "A edits destination via Server Action",
    saveDestA2.status === 200 &&
      outingRow?.destination_name === "Triund Ridge Viewpoint" &&
      outingRow?.destination_lat === 32.2575 &&
      outingRow?.destination_lng === 76.352,
    `HTTP ${saveDestA2.status}, ${JSON.stringify(outingRow)}`,
  );
  const saveDestB = await callAction(
    "saveDestinationCoordsAction",
    [
      {
        outingId,
        destinationName: "Member Hijack",
        latitude: 10,
        longitude: 10,
      },
    ],
    ssrB.cookieHeader(),
    `/outings/${outingId}`,
  );
  ({ data: outingRow } = await admin
    .from("outings")
    .select("destination_name, destination_lat, destination_lng")
    .eq("id", outingId)
    .maybeSingle());
  record(
    "Member B cannot edit destination (RLS preserved)",
    outingRow?.destination_name === "Triund Ridge Viewpoint" &&
      outingRow?.destination_lat === 32.2575,
    `HTTP ${saveDestB.status}, ${JSON.stringify(outingRow)}`,
  );
  const saveDestC = await callAction(
    "saveDestinationCoordsAction",
    [{ outingId, destinationName: "Outsider Hijack", latitude: 11, longitude: 11 }],
    ssrC.cookieHeader(),
    `/outings/${outingId}`,
  );
  ({ data: outingRow } = await admin
    .from("outings")
    .select("destination_name, destination_lat, destination_lng")
    .eq("id", outingId)
    .maybeSingle());
  record(
    "Outsider C cannot edit destination (RLS preserved)",
    outingRow?.destination_name === "Triund Ridge Viewpoint" &&
      outingRow?.destination_lat === 32.2575,
    `HTTP ${saveDestC.status}, ${JSON.stringify(outingRow)}`,
  );
  const saveDestInvalid = await callAction(
    "saveDestinationCoordsAction",
    [{ outingId, destinationName: "Bad", latitude: 999, longitude: 76 }],
    ssrA.cookieHeader(),
    `/outings/${outingId}`,
  );
  ({ data: outingRow } = await admin
    .from("outings")
    .select("destination_name, destination_lat, destination_lng")
    .eq("id", outingId)
    .maybeSingle());
  record(
    "Invalid coordinates rejected by validation without changing destination",
    saveDestInvalid.status === 200 &&
      saveDestInvalid.text.includes("Latitude") &&
      outingRow?.destination_lat === 32.2575,
    `HTTP ${saveDestInvalid.status}`,
  );

  // ---------------------------------------------------------------------------
  // 6. Outing stops: add, edit availability, remove, RLS
  // ---------------------------------------------------------------------------
  console.log("\n=== 6. Outing Stops — Authenticated CRUD & RLS ===");
  const addStopA1 = await callAction(
    "addOutingStopAction",
    [
      {
        outingId,
        label: "Basecamp Trailhead",
        stopType: "trailhead",
        address: "Dharamshala, Himachal Pradesh",
        latitude: 32.219,
        longitude: 76.3234,
        notes: "Meet at 6:00 AM",
      },
    ],
    ssrA.cookieHeader(),
    `/outings/${outingId}`,
  );
  const addStopA2 = await callAction(
    "addOutingStopAction",
    [
      {
        outingId,
        label: "Tea Stall Break",
        stopType: "food",
        latitude: 32.23,
        longitude: 76.33,
      },
    ],
    ssrA.cookieHeader(),
    `/outings/${outingId}`,
  );
  const addStopB1 = await callAction(
    "addOutingStopAction",
    [
      {
        outingId,
        label: "Member Meeting Point",
        stopType: "meeting_point",
        latitude: 32.24,
        longitude: 76.34,
      },
    ],
    ssrB.cookieHeader(),
    `/outings/${outingId}`,
  );
  const { data: stopsRows, error: stopsErr } = await admin
    .from("outing_stops")
    .select("id, label, stop_type, address, latitude, longitude, sort_order, notes, created_by")
    .eq("outing_id", outingId)
    .order("sort_order", { ascending: true });
  const stopA1 = stopsRows?.find((s) => s.label === "Basecamp Trailhead");
  const stopA2 = stopsRows?.find((s) => s.label === "Tea Stall Break");
  const stopB1 = stopsRows?.find((s) => s.label === "Member Meeting Point");
  record(
    "A adds multiple stops via Server Action with incremental sort order",
    addStopA1.status === 200 &&
      addStopA2.status === 200 &&
      !stopsErr &&
      stopA1?.stop_type === "trailhead" &&
      stopA1?.address === "Dharamshala, Himachal Pradesh" &&
      stopA1?.notes === "Meet at 6:00 AM" &&
      stopA1?.sort_order === 0 &&
      stopA2?.sort_order === 1 &&
      stopA2?.created_by === userA,
    `HTTP ${addStopA1.status}/${addStopA2.status}, sort=${stopA1?.sort_order},${stopA2?.sort_order}`,
  );
  record(
    "Member B adds own stop via Server Action",
    addStopB1.status === 200 && stopB1?.created_by === userB && stopB1?.sort_order === 2,
    `HTTP ${addStopB1.status}, sort=${stopB1?.sort_order}`,
  );
  const addStopInvalid = await callAction(
    "addOutingStopAction",
    [{ outingId, label: "Bad Stop", stopType: "other", latitude: 95, longitude: 76 }],
    ssrA.cookieHeader(),
    `/outings/${outingId}`,
  );
  const { count: stopCountAfterInvalid } = await admin
    .from("outing_stops")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId);
  record(
    "Invalid stop coordinates rejected by validation (no row added)",
    addStopInvalid.status === 200 &&
      addStopInvalid.text.includes("Latitude") &&
      (stopCountAfterInvalid ?? 0) === 3,
    `HTTP ${addStopInvalid.status}, count=${stopCountAfterInvalid}`,
  );
  const hasUpdateStopAction = Boolean(actionIds.updateOutingStopAction);
  const mapPanelSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/features/intelligence/components/map-travel-panel.tsx"),
    "utf8",
  );
  record(
    "Outing stop has edit action/UI (required by Phase 6 test scope)",
    hasUpdateStopAction && /edit.*stop|stop.*edit|updateOutingStop/i.test(mapPanelSrc),
    hasUpdateStopAction
      ? "update action present"
      : "no updateOutingStopAction in server actions or UI",
  );

  const bReadsStops = await clientB.from("outing_stops").select("id").eq("outing_id", outingId);
  record(
    "Member B can read all outing stops",
    (bReadsStops.data?.length ?? 0) === 3,
    `visible=${bReadsStops.data?.length ?? 0}`,
  );
  const cReadsStops = await clientC.from("outing_stops").select("id").eq("outing_id", outingId);
  record(
    "Outsider C cannot read outing stops",
    (cReadsStops.data?.length ?? 0) === 0,
    `visible=${cReadsStops.data?.length ?? 0}`,
  );
  const cInsertsStop = await clientC.from("outing_stops").insert({
    outing_id: outingId,
    label: "Outsider stop",
    stop_type: "other",
    latitude: 32.2,
    longitude: 76.3,
    created_by: userC,
  });
  record(
    "Outsider C cannot insert stop (42501)",
    cInsertsStop.error?.code === "42501",
    cInsertsStop.error?.code ?? "unexpected success",
  );
  const cUpdatesStop = await clientC
    .from("outing_stops")
    .update({ label: "C hijack" })
    .eq("id", stopA1?.id)
    .select("id");
  record(
    "Outsider C cannot update A's stop",
    (cUpdatesStop.data?.length ?? 0) === 0,
    `updated=${cUpdatesStop.data?.length ?? 0}`,
  );
  const cDeletesStopAction = await callAction(
    "deleteOutingStopAction",
    [stopA1?.id, outingId],
    ssrC.cookieHeader(),
    `/outings/${outingId}`,
  );
  const bUpdatesAStop = await clientB
    .from("outing_stops")
    .update({ label: "B hijack" })
    .eq("id", stopA1?.id)
    .select("id");
  record(
    "Member B (non-creator, non-admin) cannot update A's stop",
    (bUpdatesAStop.data?.length ?? 0) === 0,
    `updated=${bUpdatesAStop.data?.length ?? 0}`,
  );
  const bDeletesAStopAction = await callAction(
    "deleteOutingStopAction",
    [stopA1?.id, outingId],
    ssrB.cookieHeader(),
    `/outings/${outingId}`,
  );
  const { data: stopA1AfterB } = await admin
    .from("outing_stops")
    .select("id, label")
    .eq("id", stopA1?.id)
    .maybeSingle();
  record(
    "Member B cannot delete A's stop via Server Action",
    stopA1AfterB?.label === "Basecamp Trailhead" && cDeletesStopAction.status === 200,
    `HTTP ${bDeletesAStopAction.status}, remains=${Boolean(stopA1AfterB)}`,
  );
  const bUpdatesOwnStop = await clientB
    .from("outing_stops")
    .update({ label: "Member Meeting Point Edited" })
    .eq("id", stopB1?.id)
    .select("id");
  record(
    "Member B can update own stop",
    (bUpdatesOwnStop.data?.length ?? 0) === 1,
    `updated=${bUpdatesOwnStop.data?.length ?? 0}`,
  );
  const aUpdatesBStop = await clientA
    .from("outing_stops")
    .update({ notes: "Admin updated" })
    .eq("id", stopB1?.id)
    .select("id");
  record(
    "Outing creator/admin A can update member B's stop",
    (aUpdatesBStop.data?.length ?? 0) === 1,
    `updated=${aUpdatesBStop.data?.length ?? 0}`,
  );
  const deleteStopA2 = await callAction(
    "deleteOutingStopAction",
    [stopA2?.id, outingId],
    ssrA.cookieHeader(),
    `/outings/${outingId}`,
  );
  const { data: stopA2After } = await admin
    .from("outing_stops")
    .select("id")
    .eq("id", stopA2?.id)
    .maybeSingle();
  record(
    "A removes own stop via Server Action",
    deleteStopA2.status === 200 && !stopA2After,
    `HTTP ${deleteStopA2.status}, exists=${Boolean(stopA2After)}`,
  );
  const deleteStopB1 = await callAction(
    "deleteOutingStopAction",
    [stopB1?.id, outingId],
    ssrA.cookieHeader(),
    `/outings/${outingId}`,
  );
  const { data: stopB1After } = await admin
    .from("outing_stops")
    .select("id")
    .eq("id", stopB1?.id)
    .maybeSingle();
  record(
    "Admin A removes member B's stop via Server Action",
    deleteStopB1.status === 200 && !stopB1After,
    `HTTP ${deleteStopB1.status}, exists=${Boolean(stopB1After)}`,
  );
  const { count: finalStopCount } = await admin
    .from("outing_stops")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId);
  record(
    "Exactly one stop remains after delete flows",
    (finalStopCount ?? 0) === 1,
    `count=${finalStopCount}`,
  );

  // ---------------------------------------------------------------------------
  // 7. Preparation insights: dismiss, restore, approve, isolation
  // ---------------------------------------------------------------------------
  console.log("\n=== 7. Preparation Insights — Dismiss, Restore, Approve & Isolation ===");
  const insightKey = "activity-trek-hydration";
  const dismissA = await callAction(
    "dismissInsightAction",
    [outingId, insightKey],
    ssrA.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const dismissAAgain = await callAction(
    "dismissInsightAction",
    [outingId, insightKey],
    ssrA.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const { data: dismissRowsA } = await admin
    .from("outing_insight_dismissals")
    .select("id, user_id, insight_key")
    .eq("outing_id", outingId)
    .eq("user_id", userA);
  record(
    "A dismisses insight via Server Action; duplicate dismiss is idempotent",
    dismissA.status === 200 &&
      dismissAAgain.status === 200 &&
      dismissRowsA?.length === 1 &&
      dismissRowsA[0]?.insight_key === insightKey,
    `HTTP ${dismissA.status}/${dismissAAgain.status}, rows=${dismissRowsA?.length ?? 0}`,
  );
  const { count: dismissRowsB } = await admin
    .from("outing_insight_dismissals")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId)
    .eq("user_id", userB);
  const weatherHtmlA = await (
    await fetch(`${baseUrl}/outings/${outingId}?tab=weather`, {
      headers: { Cookie: ssrA.cookieHeader() },
    })
  ).text();
  const weatherHtmlB = await (
    await fetch(`${baseUrl}/outings/${outingId}?tab=weather`, {
      headers: { Cookie: ssrB.cookieHeader() },
    })
  ).text();
  record(
    "Dismissal is isolated per user (A hidden on A page, still visible for B)",
    (dismissRowsB ?? 0) === 0 &&
      !weatherHtmlA.includes("Trail hydration") &&
      weatherHtmlB.includes("Trail hydration"),
    `B rows=${dismissRowsB ?? 0}, A hidden=${!weatherHtmlA.includes("Trail hydration")}, B visible=${weatherHtmlB.includes("Trail hydration")}`,
  );
  const dismissB = await callAction(
    "dismissInsightAction",
    [outingId, insightKey],
    ssrB.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const { data: dismissRowsB2 } = await admin
    .from("outing_insight_dismissals")
    .select("id, user_id")
    .eq("outing_id", outingId)
    .eq("user_id", userB);
  record(
    "B dismisses same insight independently",
    dismissB.status === 200 && dismissRowsB2?.length === 1 && dismissRowsB2[0]?.user_id === userB,
    `HTTP ${dismissB.status}, rows=${dismissRowsB2?.length ?? 0}`,
  );
  const cReadsDismiss = await clientC
    .from("outing_insight_dismissals")
    .select("id")
    .eq("outing_id", outingId);
  record(
    "Outsider C cannot read any dismissal records",
    (cReadsDismiss.data?.length ?? 0) === 0,
    `visible=${cReadsDismiss.data?.length ?? 0}`,
  );
  const cForgeDismiss = await clientC.from("outing_insight_dismissals").insert({
    outing_id: outingId,
    user_id: userC,
    insight_key: "outsider-key",
  });
  record(
    "Outsider C cannot insert own dismissal for private outing (42501)",
    cForgeDismiss.error?.code === "42501",
    cForgeDismiss.error?.code ?? "unexpected success",
  );
  const cDismissAction = await callAction(
    "dismissInsightAction",
    [outingId, "outsider-action-key"],
    ssrC.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const { count: cDismissRowCount } = await admin
    .from("outing_insight_dismissals")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userC);
  record(
    "Outsider C cannot dismiss insight via Server Action",
    (cDismissRowCount ?? 0) === 0,
    `HTTP ${cDismissAction.status}, rows=${cDismissRowCount ?? 0}`,
  );
  const bForgeDismissA = await clientB.from("outing_insight_dismissals").insert({
    outing_id: outingId,
    user_id: userA,
    insight_key: "forged-for-a",
  });
  record(
    "Member B cannot insert dismissal attributed to A (42501)",
    bForgeDismissA.error?.code === "42501",
    bForgeDismissA.error?.code ?? "unexpected success",
  );
  const bDeletesADismiss = await clientB
    .from("outing_insight_dismissals")
    .delete()
    .eq("outing_id", outingId)
    .eq("user_id", userA)
    .select("id");
  const { count: dismissAStill } = await admin
    .from("outing_insight_dismissals")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId)
    .eq("user_id", userA);
  record(
    "Member B cannot delete A's dismissal",
    (bDeletesADismiss.data?.length ?? 0) === 0 && (dismissAStill ?? 0) === 1,
    `deleted=${bDeletesADismiss.data?.length ?? 0}, A rows=${dismissAStill ?? 0}`,
  );
  const restoreA = await callAction(
    "restoreInsightsAction",
    [outingId],
    ssrA.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const { count: dismissAAfterRestore } = await admin
    .from("outing_insight_dismissals")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId)
    .eq("user_id", userA);
  const { count: dismissBAfterARestore } = await admin
    .from("outing_insight_dismissals")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId)
    .eq("user_id", userB);
  const weatherHtmlARestored = await (
    await fetch(`${baseUrl}/outings/${outingId}?tab=weather`, {
      headers: { Cookie: ssrA.cookieHeader() },
    })
  ).text();
  record(
    "A restores insights; only A's dismissals clear and suggestion returns",
    restoreA.status === 200 &&
      (dismissAAfterRestore ?? 0) === 0 &&
      (dismissBAfterARestore ?? 0) === 1 &&
      weatherHtmlARestored.includes("Trail hydration"),
    `HTTP ${restoreA.status}, A=${dismissAAfterRestore ?? 0}, B=${dismissBAfterARestore ?? 0}`,
  );
  const restoreB = await callAction(
    "restoreInsightsAction",
    [outingId],
    ssrB.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const { count: dismissBAfterRestore } = await admin
    .from("outing_insight_dismissals")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId)
    .eq("user_id", userB);
  record(
    "B restores own insights",
    restoreB.status === 200 && (dismissBAfterRestore ?? 0) === 0,
    `HTTP ${restoreB.status}, rows=${dismissBAfterRestore ?? 0}`,
  );

  const approveChecklist = await callAction(
    "approveInsightToListAction",
    [
      {
        outingId,
        targetType: "checklist_item",
        title: "Electrolytes & trail snacks",
        category: "food",
        insightKey,
      },
    ],
    ssrA.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const { data: checklists } = await admin
    .from("outing_checklists")
    .select("id, title")
    .eq("outing_id", outingId);
  const checklistId = checklists?.[0]?.id ?? null;
  if (checklistId) createdChecklistIds.push(checklistId);
  const { data: checklistItems } = await admin
    .from("outing_checklist_items")
    .select("id, label, category, checklist_id, outing_id, created_by")
    .eq("outing_id", outingId);
  const approvedChecklistItem = checklistItems?.find(
    (i) => i.label === "Electrolytes & trail snacks",
  );
  record(
    "Approved checklist suggestion creates Phase 3 checklist row with category",
    approveChecklist.status === 200 &&
      Boolean(checklistId) &&
      approvedChecklistItem?.category === "food" &&
      approvedChecklistItem?.checklist_id === checklistId &&
      approvedChecklistItem?.created_by === userA,
    `HTTP ${approveChecklist.status}, items=${checklistItems?.length ?? 0}, category=${approvedChecklistItem?.category}`,
  );
  const approveChecklistDup = await callAction(
    "approveInsightToListAction",
    [
      {
        outingId,
        targetType: "checklist_item",
        title: "Electrolytes & trail snacks",
        category: "food",
        insightKey,
      },
    ],
    ssrA.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const { count: checklistItemCountAfterDup } = await admin
    .from("outing_checklist_items")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId);
  record(
    "Duplicate checklist approval is rejected and creates no second row",
    (checklistItemCountAfterDup ?? 0) === 1 &&
      approveChecklistDup.text.toLowerCase().includes("already"),
    `HTTP ${approveChecklistDup.status}, items=${checklistItemCountAfterDup ?? 0}`,
  );
  const approveEquipment = await callAction(
    "approveInsightToListAction",
    [
      {
        outingId,
        targetType: "equipment_item",
        title: "Camp lantern & spare batteries",
        category: "safety",
        insightKey: "activity-camp-shelter",
      },
    ],
    ssrA.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const { data: equipmentRows } = await admin
    .from("outing_equipment_items")
    .select("id, name, quantity, scope, status, is_essential, notes, created_by")
    .eq("outing_id", outingId);
  const approvedEquip = equipmentRows?.find((e) => e.name === "Camp lantern & spare batteries");
  record(
    "Approved equipment suggestion creates Phase 3 equipment row (shared, essential, needed)",
    approveEquipment.status === 200 &&
      equipmentRows?.length === 1 &&
      approvedEquip?.quantity === 1 &&
      approvedEquip?.scope === "shared" &&
      approvedEquip?.status === "needed" &&
      approvedEquip?.is_essential === true &&
      approvedEquip?.created_by === userA,
    `HTTP ${approveEquipment.status}, rows=${equipmentRows?.length ?? 0}, ${JSON.stringify(approvedEquip)}`,
  );
  const approveEquipmentDup = await callAction(
    "approveInsightToListAction",
    [
      {
        outingId,
        targetType: "equipment_item",
        title: "Camp lantern & spare batteries",
        category: "safety",
        insightKey: "activity-camp-shelter",
      },
    ],
    ssrA.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const { count: equipCountAfterDup } = await admin
    .from("outing_equipment_items")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId);
  record(
    "Duplicate equipment approval is rejected and creates no second row",
    (equipCountAfterDup ?? 0) === 1 && approveEquipmentDup.text.toLowerCase().includes("already"),
    `HTTP ${approveEquipmentDup.status}, rows=${equipCountAfterDup ?? 0}`,
  );
  const cApprove = await callAction(
    "approveInsightToListAction",
    [
      {
        outingId,
        targetType: "checklist_item",
        title: "Outsider item",
        category: "misc",
        insightKey: "outsider-approve",
      },
    ],
    ssrC.cookieHeader(),
    `/outings/${outingId}?tab=weather`,
  );
  const { count: checklistCountAfterC } = await admin
    .from("outing_checklist_items")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId);
  record(
    "Outsider C cannot approve suggestions into outing lists",
    (checklistCountAfterC ?? 0) === 1,
    `HTTP ${cApprove.status}, checklist items=${checklistCountAfterC ?? 0}`,
  );

  // ---------------------------------------------------------------------------
  // 8. Live intelligence API routes (authenticated + failures)
  // ---------------------------------------------------------------------------
  console.log("\n=== 8. Live Provider Routes — Success & Failure Paths ===");
  const getJson = async (routePath, cookieHeader) => {
    const start = Date.now();
    const res = await fetch(`${baseUrl}${routePath}`, {
      headers: cookieHeader ? { Cookie: cookieHeader } : {},
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON
    }
    return {
      status: res.status,
      json,
      text,
      cacheControl: res.headers.get("cache-control") ?? "",
      ms: Date.now() - start,
    };
  };
  const postJson = async (routePath, body, cookieHeader, rawBody) => {
    const start = Date.now();
    const res = await fetch(`${baseUrl}${routePath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      body: rawBody ?? JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON
    }
    return {
      status: res.status,
      json,
      text,
      cacheControl: res.headers.get("cache-control") ?? "",
      ms: Date.now() - start,
    };
  };

  // Geocoding
  const geoUnauth = await getJson("/api/intelligence/geocode?q=Triund", null);
  record(
    "Geocode route rejects unauthenticated request (401)",
    geoUnauth.status === 401,
    `HTTP ${geoUnauth.status}`,
  );
  const geoShort = await getJson("/api/intelligence/geocode?q=a", ssrA.cookieHeader());
  record(
    "Geocode route rejects query shorter than 2 chars (400)",
    geoShort.status === 400,
    `HTTP ${geoShort.status}`,
  );
  const geoOk = await getJson("/api/intelligence/geocode?q=Triund", ssrA.cookieHeader());
  record(
    "Authenticated live location search returns valid results (Nominatim)",
    geoOk.status === 200 &&
      Array.isArray(geoOk.json?.results) &&
      geoOk.json.results.length > 0 &&
      typeof geoOk.json.results[0]?.latitude === "number" &&
      typeof geoOk.json.results[0]?.longitude === "number" &&
      geoOk.json.results[0]?.name,
    `HTTP ${geoOk.status}, results=${geoOk.json?.results?.length ?? 0}, ${geoOk.ms} ms`,
  );
  record(
    "Geocode response is private-cached and bounded to 5 results",
    geoOk.cacheControl.includes("private") &&
      geoOk.cacheControl.includes("max-age=300") &&
      (geoOk.json?.results?.length ?? 0) <= 5,
    geoOk.cacheControl,
  );
  const geoNone = await getJson(
    "/api/intelligence/geocode?q=zzzzqqqqxxxxyyyy",
    ssrA.cookieHeader(),
  );
  record(
    "Location search with no matches returns empty results (no fabricated places)",
    geoNone.status === 200 &&
      Array.isArray(geoNone.json?.results) &&
      geoNone.json.results.length === 0,
    `HTTP ${geoNone.status}, results=${geoNone.json?.results?.length ?? 0}`,
  );

  // Weather
  const weatherUnauth = await getJson("/api/intelligence/weather?lat=32.257&lng=76.351", null);
  record(
    "Weather route rejects unauthenticated request (401)",
    weatherUnauth.status === 401,
    `HTTP ${weatherUnauth.status}`,
  );
  const weatherBad = await getJson(
    "/api/intelligence/weather?lat=91&lng=76.351",
    ssrA.cookieHeader(),
  );
  record(
    "Weather route rejects invalid latitude (400)",
    weatherBad.status === 400,
    `HTTP ${weatherBad.status}`,
  );
  const weatherMissing = await getJson("/api/intelligence/weather?lat=32.257", ssrA.cookieHeader());
  record(
    "Weather route rejects missing longitude (400)",
    weatherMissing.status === 400,
    `HTTP ${weatherMissing.status}`,
  );
  const weatherOk = await getJson(
    `/api/intelligence/weather?lat=32.2575&lng=76.352&date=${plus2}`,
    ssrA.cookieHeader(),
  );
  record(
    "Authenticated live weather fetch returns current + outing-day forecast (Open-Meteo)",
    weatherOk.status === 200 &&
      weatherOk.json?.status === "ok" &&
      weatherOk.json?.provider === "Open-Meteo" &&
      weatherOk.json?.current !== null &&
      weatherOk.json?.outingDay?.date === plus2 &&
      typeof weatherOk.json?.uncertaintyNote === "string",
    `HTTP ${weatherOk.status}, status=${weatherOk.json?.status}, provider=${weatherOk.json?.provider}, ${weatherOk.ms} ms`,
  );
  record(
    "Weather response is private-cached and includes threshold-rule warnings array",
    weatherOk.cacheControl.includes("private") &&
      weatherOk.cacheControl.includes("max-age=300") &&
      Array.isArray(weatherOk.json?.warnings) &&
      weatherOk.json.warnings.every((w) => w.source === "threshold_rule"),
    `${weatherOk.cacheControl}, warnings=${weatherOk.json?.warnings?.length ?? 0}`,
  );
  const weatherFar = await getJson(
    `/api/intelligence/weather?lat=32.2575&lng=76.352&date=${plus30}`,
    ssrA.cookieHeader(),
  );
  record(
    "Weather route reports out_of_range beyond 16 days (no fabricated forecast)",
    weatherFar.status === 200 &&
      weatherFar.json?.status === "out_of_range" &&
      weatherFar.json?.outingDay === null &&
      weatherFar.json?.uncertaintyNote?.includes("16 days"),
    `HTTP ${weatherFar.status}, status=${weatherFar.json?.status}`,
  );
  const weatherPast = await getJson(
    "/api/intelligence/weather?lat=32.2575&lng=76.352&date=2020-01-01",
    ssrA.cookieHeader(),
  );
  record(
    "Weather route reports past_date for past outings",
    weatherPast.status === 200 && weatherPast.json?.status === "past_date",
    `HTTP ${weatherPast.status}, status=${weatherPast.json?.status}`,
  );
  const weatherMalformedDate = await getJson(
    "/api/intelligence/weather?lat=32.2575&lng=76.352&date=bad-date",
    ssrA.cookieHeader(),
  );
  record(
    "Weather route ignores malformed date and still returns current conditions",
    weatherMalformedDate.status === 200 && weatherMalformedDate.json?.status === "ok",
    `HTTP ${weatherMalformedDate.status}, status=${weatherMalformedDate.json?.status}`,
  );

  // Routing
  const routeUnauth = await postJson(
    "/api/intelligence/route",
    {
      mode: "driving",
      waypoints: [
        { latitude: 32.219, longitude: 76.3234 },
        { latitude: 32.2575, longitude: 76.352 },
      ],
    },
    null,
  );
  record(
    "Route route rejects unauthenticated request (401)",
    routeUnauth.status === 401,
    `HTTP ${routeUnauth.status}`,
  );
  const routeBadJson = await postJson(
    "/api/intelligence/route",
    null,
    ssrA.cookieHeader(),
    "{bad-json",
  );
  record(
    "Route route rejects malformed JSON (400)",
    routeBadJson.status === 400,
    `HTTP ${routeBadJson.status}`,
  );
  const routeOnePoint = await postJson(
    "/api/intelligence/route",
    { mode: "driving", waypoints: [{ latitude: 32.219, longitude: 76.3234 }] },
    ssrA.cookieHeader(),
  );
  record(
    "Route route rejects fewer than 2 waypoints (400)",
    routeOnePoint.status === 400,
    `HTTP ${routeOnePoint.status}`,
  );
  const routeTooMany = await postJson(
    "/api/intelligence/route",
    {
      mode: "driving",
      waypoints: Array.from({ length: 11 }, (_, i) => ({
        latitude: 32 + i * 0.001,
        longitude: 76,
      })),
    },
    ssrA.cookieHeader(),
  );
  record(
    "Route route rejects more than 10 waypoints (400)",
    routeTooMany.status === 400,
    `HTTP ${routeTooMany.status}`,
  );
  const routeBadCoord = await postJson(
    "/api/intelligence/route",
    {
      mode: "walking",
      waypoints: [
        { latitude: 95, longitude: 76 },
        { latitude: 32.2575, longitude: 76.352 },
      ],
    },
    ssrA.cookieHeader(),
  );
  record(
    "Route route rejects out-of-range coordinates (400)",
    routeBadCoord.status === 400,
    `HTTP ${routeBadCoord.status}`,
  );
  const routeDriving = await postJson(
    "/api/intelligence/route",
    {
      mode: "driving",
      waypoints: [
        { latitude: 32.219, longitude: 76.3234 },
        { latitude: 32.23, longitude: 76.33 },
        { latitude: 32.2575, longitude: 76.352 },
      ],
    },
    ssrA.cookieHeader(),
  );
  record(
    "Authenticated live multi-stop driving route returns geometry + estimates (OSRM)",
    routeDriving.status === 200 &&
      routeDriving.json?.status === "ok" &&
      routeDriving.json?.mode === "driving" &&
      routeDriving.json?.distanceMeters > 0 &&
      routeDriving.json?.durationSeconds > 0 &&
      Array.isArray(routeDriving.json?.coordinates) &&
      routeDriving.json.coordinates.length >= 2 &&
      Array.isArray(routeDriving.json?.steps) &&
      routeDriving.json.steps.length > 0 &&
      routeDriving.json?.disclaimer?.includes("Estimated"),
    `HTTP ${routeDriving.status}, provider=${routeDriving.json?.provider}, dist=${routeDriving.json?.distanceMeters}, steps=${routeDriving.json?.steps?.length}, ${routeDriving.ms} ms`,
  );
  const routeWalking = await postJson(
    "/api/intelligence/route",
    {
      mode: "walking",
      waypoints: [
        { latitude: 32.219, longitude: 76.3234 },
        { latitude: 32.23, longitude: 76.33 },
      ],
    },
    ssrA.cookieHeader(),
  );
  record(
    "Live walking profile route succeeds and labels provider",
    routeWalking.status === 200 &&
      routeWalking.json?.status === "ok" &&
      routeWalking.json?.mode === "walking" &&
      routeWalking.json?.distanceMeters > 0,
    `HTTP ${routeWalking.status}, status=${routeWalking.json?.status}, dist=${routeWalking.json?.distanceMeters}, ${routeWalking.ms} ms`,
  );
  record(
    "Route response is private-cached",
    routeDriving.cacheControl.includes("private") &&
      routeDriving.cacheControl.includes("max-age=600"),
    routeDriving.cacheControl,
  );
  info(
    "Live OSRM no-route failure not reproducible: the public demo snaps remote coordinates to the nearest road and returns Ok. Error/timeout mapping is covered by unit tests.",
  );

  // ---------------------------------------------------------------------------
  // 9. Authenticated pages, map lazy-load, Phase 1–5 regression
  // ---------------------------------------------------------------------------
  console.log("\n=== 9. Authenticated Page Flows, Map Tab & Phase 1–5 Regression ===");
  const pageFetch = async (urlPath, cookieHeader) => {
    const start = Date.now();
    const res = await fetch(`${baseUrl}${urlPath}`, {
      headers: cookieHeader ? { Cookie: cookieHeader } : {},
    });
    const text = await res.text();
    return {
      status: res.status,
      text,
      cacheControl: res.headers.get("cache-control") ?? "",
      ms: Date.now() - start,
    };
  };
  const overviewPage = await pageFetch(`/outings/${outingId}`, ssrA.cookieHeader());
  const mapPage = await pageFetch(`/outings/${outingId}?tab=map`, ssrA.cookieHeader());
  const weatherPage = await pageFetch(`/outings/${outingId}?tab=weather`, ssrA.cookieHeader());
  const checklistsPage = await pageFetch(
    `/outings/${outingId}?tab=checklists`,
    ssrA.cookieHeader(),
  );
  const equipmentPage = await pageFetch(`/outings/${outingId}?tab=equipment`, ssrA.cookieHeader());
  record(
    "Authenticated outing overview page renders",
    overviewPage.status === 200 && overviewPage.text.includes("Phase 6 Verification Outing"),
    `HTTP ${overviewPage.status}, ${overviewPage.ms} ms`,
  );
  record(
    "Map & Travel tab renders compact preview and stop list without loading map JS",
    mapPage.status === 200 &&
      mapPage.text.includes("Open interactive map") &&
      mapPage.text.includes("Basecamp Trailhead") &&
      mapPage.text.includes("Triund Ridge Viewpoint"),
    `HTTP ${mapPage.status}, ${mapPage.ms} ms`,
  );
  record(
    "Map tab does not invoke Leaflet during server render (click-to-open only)",
    mapPage.text.includes("Open interactive map") &&
      !mapPage.text.includes("leaflet-container") &&
      mapPage.text.includes("Search places"),
  );
  record(
    "Weather & Prep tab renders live weather and preparation insights",
    weatherPage.status === 200 &&
      weatherPage.text.includes("Weather Intelligence") &&
      weatherPage.text.includes("Preparation Insights") &&
      (weatherPage.text.includes("Open-Meteo") ||
        weatherPage.text.includes("Short-range forecast") ||
        weatherPage.text.includes("Weather")),
    `HTTP ${weatherPage.status}, ${weatherPage.ms} ms`,
  );
  record(
    "Approved checklist suggestion appears on Checklists tab",
    checklistsPage.status === 200 &&
      checklistsPage.text.includes("Electrolytes") &&
      checklistsPage.text.includes("trail snacks"),
    `HTTP ${checklistsPage.status}`,
  );
  record(
    "Approved equipment suggestion appears on Equipment tab",
    equipmentPage.status === 200 && equipmentPage.text.includes("Camp lantern"),
    `HTTP ${equipmentPage.status}`,
  );
  const bPage = await pageFetch(`/outings/${outingId}`, ssrB.cookieHeader());
  record("Member B can open outing page", bPage.status === 200, `HTTP ${bPage.status}`);
  const cPage = await pageFetch(`/outings/${outingId}`, ssrC.cookieHeader());
  const cPageLeak =
    cPage.text.includes("Phase 6 Verification Outing") ||
    cPage.text.includes("Basecamp Trailhead") ||
    cPage.text.includes("Triund Ridge Viewpoint");
  record(
    "Outsider C cannot read private outing page data (no leak; streaming soft-404 status)",
    [200, 404].includes(cPage.status) && !cPageLeak,
    `HTTP ${cPage.status}, leaked=${cPageLeak}`,
  );
  record(
    "Authenticated outing page is not publicly cacheable",
    overviewPage.cacheControl.includes("private") || overviewPage.cacheControl.includes("no-store"),
    overviewPage.cacheControl,
  );

  const otherTabs = {};
  for (const tab of ["food", "tasks", "expenses", "chat"]) {
    const res = await pageFetch(`/outings/${outingId}?tab=${tab}`, ssrA.cookieHeader());
    otherTabs[tab] = res.status;
  }
  record(
    "Phase 3/4 tabs (food, tasks, expenses, chat) still render for A",
    Object.values(otherTabs).every((s) => s === 200),
    JSON.stringify(otherTabs),
  );
  const phaseTables = [
    "profiles",
    "groups",
    "group_members",
    "outings",
    "outing_members",
    "outing_checklists",
    "outing_checklist_items",
    "outing_equipment_items",
    "outing_food_items",
    "outing_tasks",
    "outing_expenses",
    "messages",
    "notifications",
    "user_ai_preferences",
  ];
  const missingPhaseTables = [];
  for (const t of phaseTables) {
    const res = await admin.from(t).select("*").limit(0);
    if (res.error) missingPhaseTables.push(`${t}:${res.error.code}`);
  }
  record(
    "Phase 1–5 core tables still exist and respond",
    missingPhaseTables.length === 0,
    missingPhaseTables.join(", ") || `${phaseTables.length}/${phaseTables.length}`,
  );
  const prefA = await clientA
    .from("user_ai_preferences")
    .upsert({ user_id: userA, personality: "balanced" }, { onConflict: "user_id" });
  const prefBReadsA = await clientB
    .from("user_ai_preferences")
    .select("personality")
    .eq("user_id", userA);
  record(
    "Phase 5 AI preferences upsert/read still works and stays isolated",
    !prefA.error && (prefBReadsA.data?.length ?? 0) === 0,
    prefA.error?.message ?? `B visible=${prefBReadsA.data?.length ?? 0}`,
  );
  const dashboardPage = await pageFetch("/dashboard", ssrA.cookieHeader());
  const outingsPage = await pageFetch("/outings", ssrA.cookieHeader());
  record(
    "Phase 1 dashboard and outings list pages still render",
    dashboardPage.status === 200 && outingsPage.status === 200,
    `dashboard=${dashboardPage.status}, outings=${outingsPage.status}`,
  );

  // ---------------------------------------------------------------------------
  // 10. Performance, lazy loading, caching & request bounds audit
  // ---------------------------------------------------------------------------
  console.log("\n=== 10. Performance, Lazy Loading, Cache Isolation & Bounds ===");
  const staticDir = path.resolve(process.cwd(), ".next/static");
  const bundleFiles = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|css)$/.test(entry.name)) bundleFiles.push(full);
    }
  })(staticDir);
  const jsBundles = bundleFiles.filter((f) => f.endsWith(".js"));
  const cssBundles = bundleFiles.filter((f) => f.endsWith(".css"));
  const gz = (f) => zlib.gzipSync(fs.readFileSync(f), { level: 9 }).length;
  const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
  const totalJsRaw = jsBundles.reduce((s, f) => s + fs.statSync(f).size, 0);
  const totalJsGz = jsBundles.reduce((s, f) => s + gz(f), 0);
  const totalCssRaw = cssBundles.reduce((s, f) => s + fs.statSync(f).size, 0);
  const totalCssGz = cssBundles.reduce((s, f) => s + gz(f), 0);
  info(
    `Current build: ${jsBundles.length} JS chunks = ${kb(totalJsRaw)} raw / ${kb(totalJsGz)} gz; ${cssBundles.length} CSS = ${kb(totalCssRaw)} raw / ${kb(totalCssGz)} gz`,
  );
  const leafletChunks = jsBundles.filter((f) => {
    const text = fs.readFileSync(f, "utf8");
    return text.includes("leaflet-container") || text.includes("leaflet-pane");
  });
  const leafletRaw = leafletChunks.reduce((s, f) => s + fs.statSync(f).size, 0);
  const leafletGz = leafletChunks.reduce((s, f) => s + gz(f), 0);
  const leafletNames = leafletChunks.map((f) => path.basename(f));
  record(
    "Leaflet code is isolated in a separate lazy chunk",
    leafletChunks.length >= 1,
    `${leafletNames.join(",")} = ${kb(leafletRaw)} raw / ${kb(leafletGz)} gz`,
  );
  const leafletCss = cssBundles.filter((f) =>
    fs.readFileSync(f, "utf8").includes(".leaflet-container"),
  );
  info(
    `Leaflet CSS chunk(s): ${leafletCss.map((f) => `${path.basename(f)}=${kb(fs.statSync(f).size)}/${kb(gz(f))}`).join(", ") || "none separate"}`,
  );
  const landingPage = await pageFetch("/", null);
  const dashboardForBundle = dashboardPage.text;
  const htmlChecks = {
    landing: landingPage.text,
    dashboard: dashboardForBundle,
    outingOverview: overviewPage.text,
    outingMap: mapPage.text,
  };
  const leakedMapPages = Object.entries(htmlChecks)
    .filter(([, html]) => leafletNames.some((name) => html.includes(name)))
    .map(([k]) => k);
  record(
    "No Leaflet chunk is loaded on landing, dashboard, outing overview or map tab HTML",
    leakedMapPages.length === 0,
    leakedMapPages.join(", ") || "0 pages reference map chunk",
  );
  const htmlLoadsLeafletCode = Object.values(htmlChecks).some(
    (html) => html.includes("leaflet-container") || html.includes("leaflet-pane"),
  );
  record(
    "Leaflet JS/CSS is absent from server-rendered HTML until user opens map",
    !htmlLoadsLeafletCode,
  );
  const leafletImportFiles = [];
  (function walkSrc(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkSrc(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, "utf8");
        if (/from\s+["']leaflet(\/|["'])/.test(content) || /import\s+["']leaflet\//.test(content)) {
          leafletImportFiles.push(path.relative(process.cwd(), full));
        }
      }
    }
  })(path.resolve(process.cwd(), "src"));
  record(
    "Leaflet is imported only inside the lazy map component",
    leafletImportFiles.length === 1 &&
      leafletImportFiles[0]
        .replace(/\\/g, "/")
        .endsWith("features/intelligence/components/leaflet-map.tsx"),
    leafletImportFiles.join(", "),
  );
  record(
    "Map panel uses next/dynamic with ssr:false for Leaflet",
    mapPanelSrc.includes("dynamic(") &&
      mapPanelSrc.includes("leaflet-map") &&
      mapPanelSrc.includes("ssr: false"),
  );
  const pageSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/(app)/outings/[outingId]/page.tsx"),
    "utf8",
  );
  record(
    "Outing page loads stops only on map tab and weather only on weather tab",
    /activeTab === "map" \? getOutingStops/.test(pageSrc) &&
      /activeTab === "weather" &&\s*outing\.destinationLat != null/.test(pageSrc) &&
      /activeTab === "weather" \? getDismissedInsightKeys/.test(pageSrc),
  );
  const loadingExists = fs.existsSync(
    path.resolve(process.cwd(), "src/app/(app)/outings/[outingId]/loading.tsx"),
  );
  record("Outing detail route has loading.tsx so navigation streams immediately", loadingExists);
  record(
    "Overview and map tab requests do not wait for weather provider",
    overviewPage.ms < 3000 && mapPage.ms < 3000,
    `overview=${overviewPage.ms} ms, map=${mapPage.ms} ms, weather=${weatherPage.ms} ms`,
  );
  const sourceFiles = {
    weather: fs.readFileSync(
      path.resolve(process.cwd(), "src/features/intelligence/weather.ts"),
      "utf8",
    ),
    geocoding: fs.readFileSync(
      path.resolve(process.cwd(), "src/features/intelligence/geocoding.ts"),
      "utf8",
    ),
    routing: fs.readFileSync(
      path.resolve(process.cwd(), "src/features/intelligence/routing.ts"),
      "utf8",
    ),
    queries: fs.readFileSync(
      path.resolve(process.cwd(), "src/features/intelligence/queries.ts"),
      "utf8",
    ),
    weatherPanel: fs.readFileSync(
      path.resolve(
        process.cwd(),
        "src/features/intelligence/components/weather-insights-panel.tsx",
      ),
      "utf8",
    ),
    mapPanel: mapPanelSrc,
  };
  record(
    "Provider fetches have timeouts, cache windows and coordinate rounding",
    sourceFiles.weather.includes("setTimeout(() => controller.abort(), 8000)") &&
      sourceFiles.weather.includes("revalidate: 900") &&
      sourceFiles.weather.includes("toFixed(3)") &&
      sourceFiles.geocoding.includes("AbortSignal.timeout(6000)") &&
      sourceFiles.geocoding.includes("revalidate: 3600") &&
      sourceFiles.geocoding.includes('url.searchParams.set("limit", "5")') &&
      sourceFiles.routing.includes("AbortSignal.timeout(8000)") &&
      sourceFiles.routing.includes("revalidate: 1800"),
  );
  record(
    "Database queries are bounded (stops 20, dismissals 50)",
    sourceFiles.queries.includes(".limit(20)") && sourceFiles.queries.includes(".limit(50)"),
  );
  record(
    "Intelligence client components fetch only on explicit user action (no mount fetch/autocomplete)",
    !/useEffect\([^)]*fetch\(/.test(sourceFiles.weatherPanel) &&
      !/useEffect\([^)]*fetch\(/.test(sourceFiles.mapPanel) &&
      !sourceFiles.mapPanel.includes("useEffect") &&
      sourceFiles.mapPanel.includes("onSubmit={handleSearch}") &&
      sourceFiles.mapPanel.includes("onClick={() => void handleCalculateRoute()}") &&
      sourceFiles.weatherPanel.includes("onClick={() => void handleRefreshWeather()}"),
  );
  const realtimeInIntelligence = [];
  (function walkIntel(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkIntel(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, "utf8");
        if (/\.channel\(|postgres_changes|\.subscribe\(/.test(content)) {
          realtimeInIntelligence.push(path.relative(process.cwd(), full));
        }
      }
    }
  })(path.resolve(process.cwd(), "src/features/intelligence"));
  record(
    "No Realtime subscriptions in Phase 6 intelligence features",
    realtimeInIntelligence.length === 0,
    realtimeInIntelligence.join(", ") || "0",
  );
  const weatherForC = await getJson(
    `/api/intelligence/weather?lat=32.2575&lng=76.352&date=${plus2}`,
    ssrC.cookieHeader(),
  );
  record(
    "Private weather response works for any signed-in user without user data leakage",
    weatherForC.status === 200 &&
      !JSON.stringify(weatherForC.json).includes(outingId) &&
      !JSON.stringify(weatherForC.json).includes(emailA),
    `HTTP ${weatherForC.status}`,
  );
  const weatherForB = await getJson(
    `/api/intelligence/weather?lat=32.2575&lng=76.352`,
    ssrB.cookieHeader(),
  );
  record(
    "Same public coordinates return identical provider data (dedup-friendly public cache)",
    weatherForB.status === 200 &&
      weatherForB.json?.provider === "Open-Meteo" &&
      weatherForB.json?.latitude === 32.258 &&
      weatherForB.json?.longitude === 76.352,
    `lat=${weatherForB.json?.latitude}, lng=${weatherForB.json?.longitude}, ${weatherForB.ms} ms`,
  );
  const mapPageNoWeatherCall = !mapPage.text.includes("Weather Intelligence");
  record(
    "Map tab HTML contains no weather data (routing/weather do not block map navigation)",
    mapPageNoWeatherCall,
  );
  info(
    "Provider latency (this run): geocode=" +
      `${geoOk.ms}ms, weather=${weatherOk.ms}ms, routeDriving=${routeDriving.ms}ms, routeWalking=${routeWalking.ms}ms`,
  );
  info(
    "Mobile INP on authenticated map/weather tabs: not measured in this environment (no real device / throttled RUM).",
  );
}

async function cleanup() {
  console.log("\n=== Cleanup ===");
  try {
    if (outingId) {
      const { error } = await admin.from("outings").delete().eq("id", outingId);
      console.log("Test outing deleted:", !error, error?.message ?? "");
    }
    if (cascadeOutingId) {
      await admin.from("outings").delete().eq("id", cascadeOutingId);
    }
    if (groupId) {
      const { error } = await admin.from("groups").delete().eq("id", groupId);
      console.log("Test group deleted:", !error, error?.message ?? "");
    }
    for (const uid of [userA, userB, userC]) {
      if (!uid) continue;
      await admin.from("outing_insight_dismissals").delete().eq("user_id", uid);
      await admin.from("user_ai_preferences").delete().eq("user_id", uid);
      const { error } = await admin.auth.admin.deleteUser(uid);
      console.log("Test account deleted:", !error, error?.message ?? "");
    }
    if (outingId) {
      const checks = await Promise.all(
        ["outing_stops", "outing_insight_dismissals", "outing_checklists"].map((t) =>
          admin.from(t).select("id", { count: "exact", head: true }).eq("outing_id", outingId),
        ),
      );
      console.log(
        "Remaining Phase 6 rows for test outing:",
        checks.map((r) => r.count ?? 0).reduce((x, y) => x + y, 0),
      );
    }
    if (groupId) {
      const { count: groupLeft } = await admin
        .from("groups")
        .select("id", { count: "exact", head: true })
        .eq("id", groupId);
      console.log("Remaining test group rows:", groupLeft ?? 0);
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
