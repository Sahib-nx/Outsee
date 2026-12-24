/**
 * Live Phase 4 verification against the configured Supabase project.
 * Uses two primary authenticated test accounts (A owner, B member) plus a
 * short-lived non-member probe (C) for RLS boundaries, then cleans up all data.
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
const emailA = `outsee.phase4.a.${suffix}@example.com`;
const emailB = `outsee.phase4.b.${suffix}@example.com`;
const emailC = `outsee.phase4.c.${suffix}@example.com`;
const password = `Outsee!Phase4#${suffix}`;

let userA = null;
let userB = null;
let userC = null;
let clientA = null;
let clientB = null;
let clientC = null;
let groupId = null;
let outingId = null;
let groupConvId = null;
let outingConvId = null;
const mediaPaths = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
  try {
    await c.realtime.setAuth(session.access_token);
  } catch {
    // ignore if realtime auth call differs
  }
  return { id: session.user.id, client: c };
}

function waitFor(label, timeoutMs, setup) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok, detail) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok, detail });
    };
    const timer = setTimeout(() => finish(false, `timeout after ${timeoutMs}ms`), timeoutMs);
    try {
      setup((ok, detail) => finish(ok, detail));
    } catch (err) {
      finish(false, err.message);
    }
  });
}

async function run() {
  console.log("=== Configuration ===");
  console.log("Project host:", new URL(url).host);
  console.log("Publishable key present:", publishableKey.length >= 20);
  console.log("Secret key present:", secretKey.length >= 20);
  console.log(
    "NEXT_PUBLIC_VAPID_PUBLIC_KEY configured in .env.local:",
    Boolean(fileEnv.NEXT_PUBLIC_VAPID_PUBLIC_KEY),
  );

  // -------------------------------------------------------------------------
  // 1. Schema, RPC, bucket, anon checks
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

  const phase4Tables = [
    "conversations",
    "conversation_members",
    "messages",
    "message_attachments",
    "message_reactions",
    "message_action_links",
    "notifications",
    "notification_preferences",
    "push_subscriptions",
  ];
  for (const table of phase4Tables) {
    const res = await admin.from(table).select("*").limit(0);
    record(`Table exists: ${table}`, !res.error, res.error ? res.error.message : "OK");
  }

  const rpcNames = [
    "is_conversation_member",
    "get_or_create_group_conversation",
    "get_or_create_outing_conversation",
    "mark_conversation_read",
  ];
  for (const rpc of rpcNames) {
    const hasPath = openApiPaths.some((p) => p === `/rpc/${rpc}` || p.endsWith(`/rpc/${rpc}`));
    record(`RPC exposed: ${rpc}`, hasPath, hasPath ? "in OpenAPI" : "not in OpenAPI paths");
  }

  const { data: buckets, error: bucketErr } = await admin.storage.listBuckets();
  const chatBucket = (buckets ?? []).find((b) => b.id === "chat-media");
  const expectedMimes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "video/mp4",
    "video/webm",
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
    "audio/mpeg",
    "audio/wav",
    "application/pdf",
    "text/plain",
    "text/csv",
  ];
  record(
    "Private chat-media bucket exists with 15 MB limit and allowed MIME types",
    !bucketErr &&
      chatBucket?.public === false &&
      chatBucket?.file_size_limit === 15728640 &&
      expectedMimes.every((m) => (chatBucket?.allowed_mime_types ?? []).includes(m)),
    chatBucket
      ? `public=${chatBucket.public}, limit=${chatBucket.file_size_limit}`
      : (bucketErr?.message ?? "missing"),
  );

  let anonBlocked = 0;
  for (const table of phase4Tables) {
    const res = await anon.from(table).select("*").limit(1);
    if (res.error || (Array.isArray(res.data) && res.data.length === 0)) anonBlocked += 1;
  }
  record(
    "Anon role cannot read any Phase 4 table row",
    anonBlocked === phase4Tables.length,
    `${anonBlocked}/${phase4Tables.length} blocked`,
  );

  const zeroUuid = "00000000-0000-0000-0000-000000000000";
  const anonGroupConv = await anon.rpc("get_or_create_group_conversation", {
    p_group_id: zeroUuid,
  });
  record(
    "Anon cannot execute get_or_create_group_conversation",
    Boolean(anonGroupConv.error),
    anonGroupConv.error?.code ?? "succeeded",
  );
  const anonOutingConv = await anon.rpc("get_or_create_outing_conversation", {
    p_outing_id: zeroUuid,
  });
  record(
    "Anon cannot execute get_or_create_outing_conversation",
    Boolean(anonOutingConv.error),
    anonOutingConv.error?.code ?? "succeeded",
  );
  const anonMarkRead = await anon.rpc("mark_conversation_read", { p_conversation_id: zeroUuid });
  record(
    "Anon cannot execute mark_conversation_read",
    Boolean(anonMarkRead.error),
    anonMarkRead.error?.code ?? "succeeded",
  );
  const anonIsMember = await anon.rpc("is_conversation_member", { p_conversation_id: zeroUuid });
  record(
    "Anon cannot execute is_conversation_member",
    Boolean(anonIsMember.error),
    anonIsMember.error?.code ?? "succeeded",
  );

  // -------------------------------------------------------------------------
  // 2. Setup accounts, group, outing
  // -------------------------------------------------------------------------
  console.log("\n=== 2. Setup Accounts, Group, Outing ===");
  const a = await signUpAndClient(emailA, "Phase4 Owner");
  userA = a.id;
  clientA = a.client;
  const b = await signUpAndClient(emailB, "Phase4 Member");
  userB = b.id;
  clientB = b.client;
  const c = await signUpAndClient(emailC, "Phase4 Outsider");
  userC = c.id;
  clientC = c.client;
  record("Created test account A (owner)", Boolean(userA));
  record("Created test account B (member)", Boolean(userB));
  record("Created non-member probe C", Boolean(userC));

  const { data: group, error: groupErr } = await clientA.rpc("create_group_with_owner", {
    p_name: `Phase4 Verify ${suffix}`,
    p_description: "Temporary Phase 4 verification group",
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
    p_message: "Phase 4 verification",
  });
  record("Account A invites account B", !inviteErr, inviteErr?.message ?? "sent");

  const { data: invites } = await clientB
    .from("group_invitations")
    .select("id")
    .eq("group_id", groupId)
    .eq("status", "pending");
  const invitationId = invites?.[0]?.id;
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
      title: `Phase 4 Verification Outing ${suffix}`,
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

  // -------------------------------------------------------------------------
  // 3. Group & outing conversations + RPC boundaries
  // -------------------------------------------------------------------------
  console.log("\n=== 3. Conversations & Boundaries ===");
  const { data: gConvA, error: gConvAErr } = await clientA.rpc("get_or_create_group_conversation", {
    p_group_id: groupId,
  });
  groupConvId = gConvA ?? null;
  record(
    "A opens group conversation via RPC",
    !gConvAErr && Boolean(groupConvId),
    gConvAErr?.message ?? groupConvId,
  );

  const { data: gConvB, error: gConvBErr } = await clientB.rpc("get_or_create_group_conversation", {
    p_group_id: groupId,
  });
  record(
    "B opens the same group conversation (idempotent)",
    !gConvBErr && gConvB === groupConvId,
    gConvBErr?.message ?? `same=${gConvB === groupConvId}`,
  );

  const { data: oConvA, error: oConvAErr } = await clientA.rpc(
    "get_or_create_outing_conversation",
    {
      p_outing_id: outingId,
    },
  );
  outingConvId = oConvA ?? null;
  record(
    "A opens outing conversation via RPC",
    !oConvAErr && Boolean(outingConvId),
    oConvAErr?.message ?? outingConvId,
  );

  const { data: oConvB, error: oConvBErr } = await clientB.rpc(
    "get_or_create_outing_conversation",
    {
      p_outing_id: outingId,
    },
  );
  record(
    "B opens the same outing conversation (idempotent)",
    !oConvBErr && oConvB === outingConvId,
    oConvBErr?.message ?? `same=${oConvB === outingConvId}`,
  );

  const { data: convsA } = await clientA
    .from("conversations")
    .select("id, scope, title")
    .eq("group_id", groupId);
  record(
    "A sees both group and outing conversations",
    (convsA?.length ?? 0) === 2 &&
      convsA.some((x) => x.scope === "group") &&
      convsA.some((x) => x.scope === "outing"),
    `${convsA?.length ?? 0} conversation(s)`,
  );

  const cOutGroup = await clientC.rpc("get_or_create_group_conversation", { p_group_id: groupId });
  record(
    "Non-member C cannot open group conversation",
    Boolean(cOutGroup.error),
    cOutGroup.error?.code ?? "unexpected success",
  );
  const cOutOuting = await clientC.rpc("get_or_create_outing_conversation", {
    p_outing_id: outingId,
  });
  record(
    "Non-member C cannot open outing conversation",
    Boolean(cOutOuting.error),
    cOutOuting.error?.code ?? "unexpected success",
  );
  const cOutMarkRead = await clientC.rpc("mark_conversation_read", {
    p_conversation_id: groupConvId,
  });
  record(
    "Non-member C cannot mark conversation read",
    Boolean(cOutMarkRead.error),
    cOutMarkRead.error?.code ?? "unexpected success",
  );
  const cConvs = await clientC.from("conversations").select("id").eq("group_id", groupId);
  record(
    "Non-member C cannot see group conversations",
    (cConvs.data?.length ?? 0) === 0,
    `visible=${cConvs.data?.length ?? 0}`,
  );
  const cMembers = await clientC
    .from("conversation_members")
    .select("id")
    .eq("conversation_id", groupConvId);
  record(
    "Non-member C cannot see conversation members",
    (cMembers.data?.length ?? 0) === 0,
    `visible=${cMembers.data?.length ?? 0}`,
  );

  // -------------------------------------------------------------------------
  // 4. Messaging, replies, edits, deletes, idempotency
  // -------------------------------------------------------------------------
  console.log("\n=== 4. Messaging, Replies, Edits ===");
  const { data: msgA, error: msgAErr } = await clientA
    .from("messages")
    .insert({
      conversation_id: groupConvId,
      sender_id: userA,
      kind: "text",
      body: "Bring the stove and headlamp",
      client_request_id: `msg-a-${suffix}`,
    })
    .select("id, conversation_id, sender_id, created_at")
    .single();
  record(
    "A sends text message to group chat",
    !msgAErr && Boolean(msgA?.id),
    msgAErr?.message ?? msgA?.id,
  );

  const dupClientReq = await clientA.from("messages").insert({
    conversation_id: groupConvId,
    sender_id: userA,
    kind: "text",
    body: "Duplicate request",
    client_request_id: `msg-a-${suffix}`,
  });
  record(
    "Message client_request_id unique constraint enforced",
    dupClientReq.error?.code === "23505",
    dupClientReq.error?.code ?? "unexpected success",
  );

  const forgedSender = await clientB.from("messages").insert({
    conversation_id: groupConvId,
    sender_id: userA,
    kind: "text",
    body: "Forged sender attempt",
  });
  record(
    "B cannot send message with another user's sender_id",
    Boolean(forgedSender.error),
    forgedSender.error?.code ?? "unexpected success",
  );

  const cSend = await clientC.from("messages").insert({
    conversation_id: groupConvId,
    sender_id: userC,
    kind: "text",
    body: "Outsider message attempt",
  });
  record(
    "Non-member C cannot send message to group chat",
    Boolean(cSend.error),
    cSend.error?.code ?? "unexpected success",
  );

  const longBody = await clientA.from("messages").insert({
    conversation_id: groupConvId,
    sender_id: userA,
    kind: "text",
    body: "x".repeat(4001),
  });
  record(
    "Message body over 4000 chars rejected by constraint",
    Boolean(longBody.error),
    longBody.error?.code ?? "unexpected success",
  );

  const { data: replyB, error: replyBErr } = await clientB
    .from("messages")
    .insert({
      conversation_id: groupConvId,
      sender_id: userB,
      kind: "text",
      body: "I'll bring the stove",
      reply_to_id: msgA?.id,
    })
    .select("id, reply_to_id")
    .single();
  record(
    "B replies to A's message",
    !replyBErr && replyB?.reply_to_id === msgA?.id,
    replyBErr?.message ?? JSON.stringify(replyB),
  );

  const { data: bRead } = await clientB
    .from("messages")
    .select("id, body, reply_to_id")
    .eq("conversation_id", groupConvId)
    .order("created_at", { ascending: true });
  record(
    "B can read messages and reply relation",
    (bRead?.length ?? 0) === 2 && bRead.some((m) => m.reply_to_id === msgA?.id),
    `${bRead?.length ?? 0} message(s)`,
  );

  const cRead = await clientC.from("messages").select("id").eq("conversation_id", groupConvId);
  record(
    "Non-member C cannot read group messages",
    (cRead.data?.length ?? 0) === 0,
    `visible=${cRead.data?.length ?? 0}`,
  );

  const bEditA = await clientB
    .from("messages")
    .update({ body: "Hijacked edit" })
    .eq("id", msgA?.id)
    .select("id");
  record(
    "B cannot edit A's message",
    (bEditA.data?.length ?? 0) === 0,
    `updated=${bEditA.data?.length ?? 0}`,
  );

  const { data: editedA, error: editAErr } = await clientA
    .from("messages")
    .update({ body: "Bring the stove and headlamp (updated)", edited_at: new Date().toISOString() })
    .eq("id", msgA?.id)
    .select("id, body, edited_at")
    .maybeSingle();
  record(
    "A can edit own message and edited_at is set",
    !editAErr && Boolean(editedA?.edited_at),
    editAErr?.message ?? JSON.stringify(editedA),
  );

  const { data: convAfterMsg } = await clientA
    .from("conversations")
    .select("last_message_at, last_message_preview")
    .eq("id", groupConvId)
    .maybeSingle();
  record(
    "Conversation preview trigger updated last_message metadata",
    convAfterMsg?.last_message_preview === "I'll bring the stove" &&
      Boolean(convAfterMsg?.last_message_at),
    JSON.stringify(convAfterMsg),
  );

  const cDeleteA = await clientC.from("messages").delete().eq("id", msgA?.id).select("id");
  record(
    "Non-member C cannot delete A's message",
    (cDeleteA.data?.length ?? 0) === 0,
    `deleted=${cDeleteA.data?.length ?? 0}`,
  );

  // -------------------------------------------------------------------------
  // 5. Realtime: messages, typing, presence, reactions, notifications
  // -------------------------------------------------------------------------
  console.log("\n=== 5. Realtime Delivery (Messages, Typing, Presence) ===");
  let rtBChannel = null;
  const msgReceived = waitFor("insert delivery", 12000, (done) => {
    rtBChannel = clientB
      .channel(`verify-msgs-${suffix}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${groupConvId}`,
        },
        (payload) => {
          if (payload.new?.body === "Realtime hello from A") done(true, `id=${payload.new?.id}`);
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setTimeout(async () => {
            const ins = await clientA.from("messages").insert({
              conversation_id: groupConvId,
              sender_id: userA,
              kind: "text",
              body: "Realtime hello from A",
            });
            if (ins.error) done(false, `insert error: ${ins.error.message}`);
          }, 800);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          done(false, status);
        }
      });
  });
  const msgRtResult = await msgReceived;
  record(
    "B receives new message in real time via postgres_changes",
    msgRtResult.ok,
    msgRtResult.detail,
  );
  if (rtBChannel) void clientB.removeChannel(rtBChannel);

  // Reaction realtime
  let rtReactChannel = null;
  const reactReceived = waitFor("reaction delivery", 12000, (done) => {
    rtReactChannel = clientB
      .channel(`verify-reactions-${suffix}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "message_reactions",
          filter: `conversation_id=eq.${groupConvId}`,
        },
        (payload) => {
          if (payload.new?.emoji === "🔥") done(true, `emoji=${payload.new?.emoji}`);
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void clientA
            .from("message_reactions")
            .insert({
              message_id: msgA?.id,
              conversation_id: groupConvId,
              user_id: userA,
              emoji: "🔥",
            })
            .then(() => {});
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          done(false, status);
        }
      });
  });
  const reactRtResult = await reactReceived;
  record(
    "B receives reaction in real time via postgres_changes",
    reactRtResult.ok,
    reactRtResult.detail,
  );
  if (rtReactChannel) void clientB.removeChannel(rtReactChannel);

  // Typing broadcast + presence
  const channelName = `conv-verify-${suffix}`;
  const chA = clientA.channel(channelName, { config: { presence: { key: userA } } });
  const chB = clientB.channel(channelName, { config: { presence: { key: userB } } });
  let typingSeen = false;
  chB.on("broadcast", { event: "typing" }, (payload) => {
    if (payload.payload?.userId === userA) typingSeen = true;
  });
  const presSubA = new Promise((resolve) => chA.subscribe((s) => resolve(s)));
  const presSubB = new Promise((resolve) => chB.subscribe((s) => resolve(s)));
  const [statusA, statusB] = await Promise.all([presSubA, presSubB]);
  record(
    "A and B subscribe to Realtime channel",
    statusA === "SUBSCRIBED" && statusB === "SUBSCRIBED",
    `${statusA}/${statusB}`,
  );
  if (statusA === "SUBSCRIBED" && statusB === "SUBSCRIBED") {
    await chA.track({ name: "Phase4 Owner" });
    await chB.track({ name: "Phase4 Member" });
    const presenceResult = await waitFor("presence sync", 8000, (done) => {
      const probe = async () => {
        const state = chB.presenceState();
        if (Object.keys(state).length >= 2) return done(true, `keys=${Object.keys(state).length}`);
        if (!typingSeen) {
          await chA.send({
            type: "broadcast",
            event: "typing",
            payload: { userId: userA, name: "Phase4 Owner" },
          });
        }
        setTimeout(probe, 300);
      };
      void probe();
    });
    record(
      "Typing broadcast delivered from A to B",
      typingSeen,
      typingSeen ? "received" : presenceResult.detail,
    );
    record("Presence shows both A and B online", presenceResult.ok, presenceResult.detail);
  }
  void clientA.removeChannel(chA);
  void clientB.removeChannel(chB);

  // -------------------------------------------------------------------------
  // 6. Reactions
  // -------------------------------------------------------------------------
  console.log("\n=== 6. Reactions ===");
  const { data: bReact, error: bReactErr } = await clientB
    .from("message_reactions")
    .insert({
      message_id: replyB?.id,
      conversation_id: groupConvId,
      user_id: userB,
      emoji: "👍",
    })
    .select("id, emoji, user_id")
    .single();
  record(
    "B adds reaction to A's message",
    !bReactErr && Boolean(bReact?.id),
    bReactErr?.message ?? bReact?.id,
  );

  const dupReact = await clientB.from("message_reactions").insert({
    message_id: replyB?.id,
    conversation_id: groupConvId,
    user_id: userB,
    emoji: "👍",
  });
  record(
    "Duplicate reaction by same user rejected by unique constraint",
    Boolean(dupReact.error),
    dupReact.error?.code ?? "unexpected success",
  );

  const forgedReact = await clientB.from("message_reactions").insert({
    message_id: replyB?.id,
    conversation_id: groupConvId,
    user_id: userA,
    emoji: "🎉",
  });
  record(
    "B cannot add reaction as another user",
    Boolean(forgedReact.error),
    forgedReact.error?.code ?? "unexpected success",
  );

  const cReact = await clientC.from("message_reactions").insert({
    message_id: replyB?.id,
    conversation_id: groupConvId,
    user_id: userC,
    emoji: "👍",
  });
  record(
    "Non-member C cannot add reaction",
    Boolean(cReact.error),
    cReact.error?.code ?? "unexpected success",
  );

  const bDeleteAReact = await clientB
    .from("message_reactions")
    .delete()
    .eq("message_id", msgA?.id)
    .select("id");
  record(
    "B cannot delete A's reaction",
    (bDeleteAReact.data?.length ?? 0) === 0,
    `deleted=${bDeleteAReact.data?.length ?? 0}`,
  );

  const { data: aReacts } = await clientA
    .from("message_reactions")
    .select("id, user_id, emoji")
    .eq("conversation_id", groupConvId);
  record(
    "A can read all conversation reactions",
    (aReacts?.length ?? 0) === 2,
    `${aReacts?.length ?? 0} reaction(s)`,
  );

  const bDeleteOwnReact = await clientB
    .from("message_reactions")
    .delete()
    .eq("id", bReact?.id)
    .select("id");
  record(
    "B can remove own reaction",
    (bDeleteOwnReact.data?.length ?? 0) === 1,
    `deleted=${bDeleteOwnReact.data?.length ?? 0}`,
  );

  // -------------------------------------------------------------------------
  // 7. Read status
  // -------------------------------------------------------------------------
  console.log("\n=== 7. Read Status ===");
  await admin
    .from("conversation_members")
    .update({ last_read_at: new Date(Date.now() - 60000).toISOString() })
    .eq("conversation_id", groupConvId)
    .eq("user_id", userB);
  const { count: unreadBefore } = await clientB
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", groupConvId)
    .neq("sender_id", userB);
  record(
    "Unread count logic detects messages from others",
    (unreadBefore ?? 0) >= 2,
    `unread=${unreadBefore}`,
  );

  const { error: readErr } = await clientB.rpc("mark_conversation_read", {
    p_conversation_id: groupConvId,
  });
  const { data: memberB } = await admin
    .from("conversation_members")
    .select("last_read_at, muted")
    .eq("conversation_id", groupConvId)
    .eq("user_id", userB)
    .maybeSingle();
  record(
    "B marks conversation read and last_read_at updates",
    !readErr && Date.now() - new Date(memberB?.last_read_at ?? 0).getTime() < 15000,
    readErr?.message ?? String(memberB?.last_read_at),
  );

  const { data: mutedB, error: muteErr } = await clientB
    .from("conversation_members")
    .update({ muted: true })
    .eq("conversation_id", groupConvId)
    .eq("user_id", userB)
    .select("muted")
    .maybeSingle();
  record(
    "B can mute own conversation membership",
    !muteErr && mutedB?.muted === true,
    muteErr?.message ?? JSON.stringify(mutedB),
  );

  const muteOther = await clientB
    .from("conversation_members")
    .update({ muted: false })
    .eq("conversation_id", groupConvId)
    .eq("user_id", userA)
    .select("id");
  record(
    "B cannot modify A's conversation membership",
    (muteOther.data?.length ?? 0) === 0,
    `updated=${muteOther.data?.length ?? 0}`,
  );

  // -------------------------------------------------------------------------
  // 8. Voice + private media uploads and signed URLs
  // -------------------------------------------------------------------------
  console.log("\n=== 8. Voice & Private Media Storage ===");
  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82,
  ]);
  const voiceBytes = new Uint8Array(Array.from({ length: 2048 }, (_, i) => i % 251));

  // Voice message by A
  const voicePath = `${groupConvId}/${Date.now()}-voice.webm`;
  mediaPaths.push(voicePath);
  const voiceUpload = await clientA.storage
    .from("chat-media")
    .upload(voicePath, voiceBytes, { contentType: "audio/webm", upsert: false });
  record(
    "A uploads voice recording to chat-media",
    !voiceUpload.error,
    voiceUpload.error?.message ?? "uploaded",
  );

  const { data: voiceMsg, error: voiceMsgErr } = await clientA
    .from("messages")
    .insert({
      conversation_id: groupConvId,
      sender_id: userA,
      kind: "voice",
      body: null,
    })
    .select("id")
    .single();
  const { error: voiceAttErr } = await clientA.from("message_attachments").insert({
    message_id: voiceMsg?.id,
    conversation_id: groupConvId,
    kind: "audio",
    storage_path: voicePath,
    file_name: "voice-message.webm",
    mime_type: "audio/webm",
    size_bytes: voiceBytes.length,
    duration_seconds: 12.5,
  });
  record(
    "Voice message and attachment metadata recorded",
    !voiceMsgErr && Boolean(voiceMsg?.id) && !voiceAttErr,
    voiceMsgErr?.message ?? voiceAttErr?.message ?? voiceMsg?.id,
  );

  const { data: signedVoiceB, error: signVoiceErr } = await clientB.storage
    .from("chat-media")
    .createSignedUrl(voicePath, 300);
  let voiceFetchStatus = 0;
  let voiceFetchBytes = 0;
  if (signedVoiceB?.signedUrl) {
    const res = await fetch(signedVoiceB.signedUrl);
    voiceFetchStatus = res.status;
    voiceFetchBytes = (await res.arrayBuffer()).byteLength;
  }
  record(
    "B (member) gets signed voice URL and can download for playback",
    !signVoiceErr && voiceFetchStatus === 200 && voiceFetchBytes === voiceBytes.length,
    signVoiceErr?.message ?? `HTTP ${voiceFetchStatus}, bytes=${voiceFetchBytes}`,
  );

  const { data: attRowB } = await clientB
    .from("message_attachments")
    .select("duration_seconds, kind, mime_type")
    .eq("message_id", voiceMsg?.id)
    .maybeSingle();
  record(
    "B reads voice attachment metadata",
    attRowB?.kind === "audio" && Number(attRowB?.duration_seconds) === 12.5,
    JSON.stringify(attRowB),
  );

  // Private image upload by B
  const imagePath = `${groupConvId}/${Date.now()}-photo.png`;
  mediaPaths.push(imagePath);
  const imageUpload = await clientB.storage
    .from("chat-media")
    .upload(imagePath, pngBytes, { contentType: "image/png", upsert: false });
  record(
    "B uploads private image to chat-media",
    !imageUpload.error,
    imageUpload.error?.message ?? "uploaded",
  );

  const { data: mediaMsg, error: mediaMsgErr } = await clientB
    .from("messages")
    .insert({
      conversation_id: groupConvId,
      sender_id: userB,
      kind: "media",
      body: "Campsite photo",
    })
    .select("id")
    .single();
  const { error: imgAttErr } = await clientB.from("message_attachments").insert({
    message_id: mediaMsg?.id,
    conversation_id: groupConvId,
    kind: "image",
    storage_path: imagePath,
    file_name: "photo.png",
    mime_type: "image/png",
    size_bytes: pngBytes.length,
  });
  record(
    "Media message and image attachment recorded",
    !mediaMsgErr && !imgAttErr,
    imgAttErr?.message ?? mediaMsg?.id,
  );

  const { data: signedImgA, error: signImgErr } = await clientA.storage
    .from("chat-media")
    .createSignedUrl(imagePath, 300);
  let imgFetchStatus = 0;
  if (signedImgA?.signedUrl) {
    const res = await fetch(signedImgA.signedUrl);
    imgFetchStatus = res.status;
  }
  record(
    "A (member) can access B's media via signed URL",
    !signImgErr && imgFetchStatus === 200,
    signImgErr?.message ?? `HTTP ${imgFetchStatus}`,
  );

  const publicUrl = clientB.storage.from("chat-media").getPublicUrl(imagePath).data.publicUrl;
  const publicFetch = await fetch(publicUrl);
  record(
    "Public URL does not expose private chat media",
    publicFetch.status !== 200,
    `HTTP ${publicFetch.status}`,
  );

  const { error: outsiderSignErr } = await clientC.storage
    .from("chat-media")
    .createSignedUrl(imagePath, 300);
  record(
    "Non-member C cannot create signed URL for chat media",
    Boolean(outsiderSignErr),
    outsiderSignErr?.message ?? "unexpected success",
  );

  const anonSign = await anon.storage.from("chat-media").createSignedUrl(imagePath, 60);
  record(
    "Anon cannot create signed URL for chat media",
    Boolean(anonSign.error),
    anonSign.error?.message ?? "unexpected success",
  );

  const anonUpload = await anon.storage
    .from("chat-media")
    .upload(`${groupConvId}/anon-${Date.now()}.png`, pngBytes, { contentType: "image/png" });
  record(
    "Anon cannot upload to chat-media",
    Boolean(anonUpload.error),
    anonUpload.error?.message ?? "unexpected success",
  );

  const outsiderUpload = await clientC.storage
    .from("chat-media")
    .upload(`${groupConvId}/outsider-${Date.now()}.png`, pngBytes, { contentType: "image/png" });
  record(
    "Non-member C cannot upload to group conversation folder",
    Boolean(outsiderUpload.error),
    outsiderUpload.error?.message ?? "unexpected success",
  );

  const badMime = await clientA.storage
    .from("chat-media")
    .upload(`${groupConvId}/bad-${Date.now()}.exe`, new Blob(["bad"]), {
      contentType: "application/x-msdownload",
    });
  record(
    "Bucket rejects disallowed MIME type",
    Boolean(badMime.error),
    badMime.error?.message ?? "unexpected success",
  );

  const badAttachment = await clientA.from("message_attachments").insert({
    message_id: msgA?.id,
    conversation_id: groupConvId,
    kind: "image",
    storage_path: "x/y.png",
    file_name: "y.png",
    mime_type: "image/png",
    size_bytes: 0,
  });
  record(
    "Attachment size_bytes > 0 constraint enforced",
    Boolean(badAttachment.error),
    badAttachment.error?.code ?? "unexpected success",
  );

  const forgedAttachment = await clientB.from("message_attachments").insert({
    message_id: msgA?.id,
    conversation_id: groupConvId,
    kind: "image",
    storage_path: imagePath,
    file_name: "forged.png",
    mime_type: "image/png",
    size_bytes: 10,
  });
  record(
    "B cannot attach media to A's message",
    Boolean(forgedAttachment.error),
    forgedAttachment.error?.code ?? "unexpected success",
  );

  // B must NOT delete A's upload (voicePath was uploaded by A; imagePath was uploaded by B)
  const bDeleteAVoice = await clientB.storage.from("chat-media").remove([voicePath]);
  await sleep(500);
  const afterBDelete = await admin.storage.from("chat-media").list(groupConvId);
  const aVoiceStillThere = (afterBDelete.data ?? []).some(
    (f) => `${groupConvId}/${f.name}` === voicePath,
  );
  record(
    "B cannot delete A's chat media object (owner-only delete)",
    aVoiceStillThere && (bDeleteAVoice.data?.length ?? 0) === 0,
    `present=${aVoiceStillThere}, removeError=${bDeleteAVoice.error?.message ?? "none"}, removedCount=${bDeleteAVoice.data?.length ?? 0}`,
  );

  // A must NOT delete B's upload
  const aDeleteBImage = await clientA.storage.from("chat-media").remove([imagePath]);
  await sleep(500);
  const afterADelete = await admin.storage.from("chat-media").list(groupConvId);
  const bImageStillThere = (afterADelete.data ?? []).some(
    (f) => `${groupConvId}/${f.name}` === imagePath,
  );
  record(
    "A cannot delete B's chat media object (owner-only delete)",
    bImageStillThere && (aDeleteBImage.data?.length ?? 0) === 0,
    `present=${bImageStillThere}, removeError=${aDeleteBImage.error?.message ?? "none"}, removedCount=${aDeleteBImage.data?.length ?? 0}`,
  );

  // Non-member C and anon must NOT delete either object
  const cDeleteBoth = await clientC.storage.from("chat-media").remove([voicePath, imagePath]);
  const anonDeleteBoth = await anon.storage.from("chat-media").remove([voicePath, imagePath]);
  await sleep(500);
  const afterOutsiderDelete = await admin.storage.from("chat-media").list(groupConvId);
  const bothStillThere =
    (afterOutsiderDelete.data ?? []).some((f) => `${groupConvId}/${f.name}` === voicePath) &&
    (afterOutsiderDelete.data ?? []).some((f) => `${groupConvId}/${f.name}` === imagePath);
  record(
    "Non-member C and anon cannot delete chat media objects",
    bothStillThere &&
      (cDeleteBoth.data?.length ?? 0) === 0 &&
      (anonDeleteBoth.data?.length ?? 0) === 0,
    `bothPresent=${bothStillThere}, cRemoved=${cDeleteBoth.data?.length ?? 0}, anonRemoved=${anonDeleteBoth.data?.length ?? 0}`,
  );

  const aDeleteVoice = await clientA.storage.from("chat-media").remove([voicePath]);
  record(
    "A (owner) can delete own chat media object",
    !aDeleteVoice.error && (aDeleteVoice.data?.length ?? 0) === 1,
    aDeleteVoice.error?.message ?? "removed",
  );
  if ((aDeleteVoice.data?.length ?? 0) === 1) {
    const i = mediaPaths.indexOf(voicePath);
    if (i >= 0) mediaPaths.splice(i, 1);
  }

  // Fresh upload owned by B to verify owner delete independently
  const ownPath = `${groupConvId}/${Date.now()}-own.png`;
  mediaPaths.push(ownPath);
  const ownUpload = await clientB.storage
    .from("chat-media")
    .upload(ownPath, pngBytes, { contentType: "image/png", upsert: false });
  if (ownUpload.error) {
    record(
      "B (owner) can delete own chat media object",
      false,
      `setup upload failed: ${ownUpload.error.message}`,
    );
  } else {
    const bDeleteOwnImage = await clientB.storage.from("chat-media").remove([ownPath]);
    await sleep(500);
    const afterOwnDelete = await admin.storage.from("chat-media").list(groupConvId);
    const ownStillThere = (afterOwnDelete.data ?? []).some(
      (f) => `${groupConvId}/${f.name}` === ownPath,
    );
    record(
      "B (owner) can delete own chat media object",
      !bDeleteOwnImage.error && !ownStillThere,
      bDeleteOwnImage.error?.message ?? `present=${ownStillThere}`,
    );
    if (!ownStillThere) {
      const i = mediaPaths.indexOf(ownPath);
      if (i >= 0) mediaPaths.splice(i, 1);
    }
  }
  if (!bImageStillThere) {
    const i = mediaPaths.indexOf(imagePath);
    if (i >= 0) mediaPaths.splice(i, 1);
  }

  // -------------------------------------------------------------------------
  // 9. Notifications & preferences
  // -------------------------------------------------------------------------
  console.log("\n=== 9. Notifications & Preferences ===");
  const dedupe = `notif-${suffix}`;
  const { data: notifB, error: notifBErr } = await admin
    .from("notifications")
    .insert({
      user_id: userB,
      type: "message",
      title: "New message in Phase4 Verify",
      body: "You have a new message.",
      href: "/notifications",
      actor_id: userA,
      entity_id: groupConvId,
      dedupe_key: dedupe,
    })
    .select("id, is_read")
    .single();
  record(
    "Notification created for B (server/service-role path)",
    !notifBErr && Boolean(notifB?.id),
    notifBErr?.message ?? notifB?.id,
  );

  const dupNotif = await admin.from("notifications").insert({
    user_id: userB,
    type: "message",
    title: "Duplicate notification",
    dedupe_key: dedupe,
  });
  record(
    "Notification dedupe_key unique constraint enforced",
    dupNotif.error?.code === "23505",
    dupNotif.error?.code ?? "unexpected success",
  );

  const { data: bNotifs } = await clientB
    .from("notifications")
    .select("id, title, is_read, read_at")
    .eq("id", notifB?.id);
  record(
    "B can read own notification",
    (bNotifs?.length ?? 0) === 1 && bNotifs[0].is_read === false,
    `${bNotifs?.length ?? 0} row(s)`,
  );

  const { data: aSeesB } = await clientA.from("notifications").select("id").eq("id", notifB?.id);
  record(
    "A cannot read B's notification",
    (aSeesB?.length ?? 0) === 0,
    `visible=${aSeesB?.length ?? 0}`,
  );

  const bUpdateA = await clientA
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notifB?.id)
    .select("id");
  record(
    "A cannot mark B's notification read",
    (bUpdateA.data?.length ?? 0) === 0,
    `updated=${bUpdateA.data?.length ?? 0}`,
  );

  const { data: notifRead, error: notifReadErr } = await clientB
    .from("notifications")
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq("id", notifB?.id)
    .select("id, is_read, read_at")
    .maybeSingle();
  record(
    "B marks notification read and read_at is recorded",
    !notifReadErr && notifRead?.is_read === true && Boolean(notifRead?.read_at),
    notifReadErr?.message ?? JSON.stringify(notifRead),
  );

  const selfInsertNotif = await clientB.from("notifications").insert({
    user_id: userB,
    type: "message",
    title: "Client-forged notification",
    dedupe_key: `forge-${suffix}`,
  });
  record(
    "Authenticated client cannot insert notifications directly (no INSERT policy)",
    Boolean(selfInsertNotif.error),
    selfInsertNotif.error?.code ?? "unexpected success",
  );

  // Realtime notification delivery to B
  let rtNotifChannel = null;
  const notifReceived = waitFor("notification delivery", 12000, (done) => {
    rtNotifChannel = clientB
      .channel(`verify-notifs-${suffix}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${userB}`,
        },
        (payload) => {
          if (payload.new?.title === "Realtime notification") done(true, `id=${payload.new?.id}`);
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void admin
            .from("notifications")
            .insert({
              user_id: userB,
              type: "message",
              title: "Realtime notification",
              dedupe_key: `rt-${suffix}`,
            })
            .then(() => {});
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          done(false, status);
        }
      });
  });
  const notifRtResult = await notifReceived;
  record(
    "B receives notification in real time via postgres_changes",
    notifRtResult.ok,
    notifRtResult.detail,
  );
  if (rtNotifChannel) void clientB.removeChannel(rtNotifChannel);

  // Preferences
  const { error: prefErr } = await clientB.from("notification_preferences").upsert(
    {
      user_id: userB,
      messages_enabled: true,
      replies_mentions_enabled: true,
      invites_enabled: false,
      outing_updates_enabled: true,
      tasks_enabled: true,
      expenses_enabled: true,
      push_enabled: true,
    },
    { onConflict: "user_id" },
  );
  record("B saves own notification preferences", !prefErr, prefErr?.message ?? "saved");

  const { data: prefsB } = await clientB
    .from("notification_preferences")
    .select("*")
    .eq("user_id", userB)
    .maybeSingle();
  record(
    "B reads own notification preferences",
    prefsB?.invites_enabled === false && prefsB?.push_enabled === true,
    JSON.stringify({ invites: prefsB?.invites_enabled, push: prefsB?.push_enabled }),
  );

  const aReadsBPrefs = await clientA
    .from("notification_preferences")
    .select("*")
    .eq("user_id", userB);
  record(
    "A cannot read B's notification preferences",
    (aReadsBPrefs.data?.length ?? 0) === 0,
    `visible=${aReadsBPrefs.data?.length ?? 0}`,
  );
  const aWritesBPrefs = await clientA
    .from("notification_preferences")
    .upsert({ user_id: userB, push_enabled: false }, { onConflict: "user_id" });
  const { data: prefsBAfter } = await admin
    .from("notification_preferences")
    .select("push_enabled")
    .eq("user_id", userB)
    .maybeSingle();
  record(
    "A cannot change B's notification preferences",
    Boolean(aWritesBPrefs.error) || prefsBAfter?.push_enabled === true,
    aWritesBPrefs.error?.code ?? `push_enabled=${prefsBAfter?.push_enabled}`,
  );

  // -------------------------------------------------------------------------
  // 10. Push subscriptions
  // -------------------------------------------------------------------------
  console.log("\n=== 10. Push Subscriptions ===");
  const endpoint = `https://fcm.googleapis.com/fcm/send/verify-${suffix}`;
  const { data: subB, error: subBErr } = await clientB
    .from("push_subscriptions")
    .insert({
      user_id: userB,
      endpoint,
      p256dh: "A".repeat(40),
      auth: "B".repeat(20),
      user_agent: "phase4-verify",
    })
    .select("id, endpoint")
    .single();
  record(
    "B stores own HTTPS push subscription",
    !subBErr && Boolean(subB?.id),
    subBErr?.message ?? subB?.id,
  );

  const dupSub = await clientA.from("push_subscriptions").insert({
    user_id: userA,
    endpoint,
    p256dh: "A".repeat(40),
    auth: "B".repeat(20),
  });
  record(
    "Duplicate endpoint rejected by unique constraint",
    Boolean(dupSub.error),
    dupSub.error?.code ?? "unexpected success",
  );

  const badSubHttp = await clientB.from("push_subscriptions").insert({
    user_id: userB,
    endpoint: "http://insecure.example/push",
    p256dh: "A".repeat(40),
    auth: "B".repeat(20),
  });
  record(
    "HTTP (non-HTTPS) push endpoint rejected",
    Boolean(badSubHttp.error),
    badSubHttp.error?.code ?? "unexpected success",
  );

  const shortKeys = await clientB.from("push_subscriptions").insert({
    user_id: userB,
    endpoint: `https://fcm.googleapis.com/fcm/send/short-${suffix}`,
    p256dh: "short",
    auth: "short",
  });
  record(
    "Push subscription key length constraints enforced",
    Boolean(shortKeys.error),
    shortKeys.error?.code ?? "unexpected success",
  );

  const forgedSub = await clientB.from("push_subscriptions").insert({
    user_id: userA,
    endpoint: `https://fcm.googleapis.com/fcm/send/forged-${suffix}`,
    p256dh: "A".repeat(40),
    auth: "B".repeat(20),
  });
  record(
    "B cannot store push subscription for another user",
    Boolean(forgedSub.error),
    forgedSub.error?.code ?? "unexpected success",
  );

  const aSeesBSub = await clientA.from("push_subscriptions").select("id").eq("user_id", userB);
  record(
    "A cannot read B's push subscription",
    (aSeesBSub.data?.length ?? 0) === 0,
    `visible=${aSeesBSub.data?.length ?? 0}`,
  );

  const cSeesSub = await clientC.from("push_subscriptions").select("id").eq("user_id", userB);
  record(
    "Non-member C cannot read B's push subscription",
    (cSeesSub.data?.length ?? 0) === 0,
    `visible=${cSeesSub.data?.length ?? 0}`,
  );

  const aDeleteBSub = await clientA
    .from("push_subscriptions")
    .delete()
    .eq("id", subB?.id)
    .select("id");
  record(
    "A cannot delete B's push subscription",
    (aDeleteBSub.data?.length ?? 0) === 0,
    `deleted=${aDeleteBSub.data?.length ?? 0}`,
  );

  const bDeleteSub = await clientB
    .from("push_subscriptions")
    .delete()
    .eq("id", subB?.id)
    .select("id");
  record(
    "B can delete own push subscription",
    (bDeleteSub.data?.length ?? 0) === 1,
    `deleted=${bDeleteSub.data?.length ?? 0}`,
  );

  // -------------------------------------------------------------------------
  // 11. Message-to-action conversion
  // -------------------------------------------------------------------------
  console.log("\n=== 11. Message-to-Action Conversion ===");
  // Mirror of convertMessageToAction server logic, executed as member B.
  const { data: actionMsg, error: actionMsgErr } = await clientA
    .from("messages")
    .insert({
      conversation_id: outingConvId,
      sender_id: userA,
      kind: "text",
      body: "We need a first-aid kit and 3 tents",
    })
    .select("id")
    .single();
  record(
    "A sends outing chat message for conversion",
    !actionMsgErr && Boolean(actionMsg?.id),
    actionMsgErr?.message ?? actionMsg?.id,
  );

  const { data: taskFromMsg, error: taskFromMsgErr } = await clientB
    .from("outing_tasks")
    .insert({
      outing_id: outingId,
      title: "We need a first-aid kit and 3 tents",
      priority: "medium",
      status: "pending",
      description: "Created from chat message",
      created_by: userB,
    })
    .select("id")
    .single();
  const { data: linkTask, error: linkTaskErr } = await clientB
    .from("message_action_links")
    .insert({
      message_id: actionMsg?.id,
      conversation_id: outingConvId,
      outing_id: outingId,
      action_type: "task",
      target_id: taskFromMsg?.id,
      created_by: userB,
    })
    .select("id, action_type, target_id")
    .single();
  record(
    "B converts message to outing task with origin link",
    !taskFromMsgErr && !linkTaskErr && linkTask?.target_id === taskFromMsg?.id,
    linkTaskErr?.message ?? JSON.stringify(linkTask),
  );

  const dupLink = await clientA.from("message_action_links").insert({
    message_id: actionMsg?.id,
    conversation_id: outingConvId,
    outing_id: outingId,
    action_type: "task",
    created_by: userA,
  });
  record(
    "Duplicate conversion (message_id, action_type) rejected",
    dupLink.error?.code === "23505",
    dupLink.error?.code ?? "unexpected success",
  );

  const forgedLink = await clientB.from("message_action_links").insert({
    message_id: actionMsg?.id,
    conversation_id: outingConvId,
    outing_id: outingId,
    action_type: "equipment_item",
    created_by: userA,
  });
  record(
    "B cannot create action link attributed to A",
    Boolean(forgedLink.error),
    forgedLink.error?.code ?? "unexpected success",
  );

  const cLink = await clientC.from("message_action_links").insert({
    message_id: actionMsg?.id,
    conversation_id: outingConvId,
    outing_id: outingId,
    action_type: "food_item",
    created_by: userC,
  });
  record(
    "Non-member C cannot create action link",
    Boolean(cLink.error),
    cLink.error?.code ?? "unexpected success",
  );

  const { data: linksA } = await clientA
    .from("message_action_links")
    .select("id, action_type, target_id")
    .eq("message_id", actionMsg?.id);
  record(
    "A can read action link history",
    (linksA?.length ?? 0) === 1 && linksA[0].action_type === "task",
    `${linksA?.length ?? 0} link(s)`,
  );

  // expense_draft conversion must not create an expense
  const { error: draftLinkErr } = await clientA.from("message_action_links").insert({
    message_id: actionMsg?.id,
    conversation_id: outingConvId,
    outing_id: outingId,
    action_type: "expense_draft",
    target_id: null,
    created_by: userA,
  });
  const { count: expenseCount } = await admin
    .from("outing_expenses")
    .select("id", { count: "exact", head: true })
    .eq("outing_id", outingId);
  record(
    "expense_draft conversion links without auto-creating an expense",
    !draftLinkErr && (expenseCount ?? 0) === 0,
    draftLinkErr?.message ?? `expenses=${expenseCount}`,
  );

  // -------------------------------------------------------------------------
  // 12. Migration SQL audit
  // -------------------------------------------------------------------------
  console.log("\n=== 12. Migration SQL Audit (policies, indexes, realtime, RLS) ===");
  const p4sql = fs.readFileSync(
    path.resolve(
      process.cwd(),
      "supabase/migrations/20261224000003_phase4_social_and_realtime.sql",
    ),
    "utf8",
  );
  const mediaSql = fs.readFileSync(
    path.resolve(process.cwd(), "supabase/migrations/20261224000004_storage_chat_media.sql"),
    "utf8",
  );

  const expectedPolicies = [
    "conversations_select_member",
    "conversation_members_select_member",
    "conversation_members_update_self",
    "messages_select_member",
    "messages_insert_member_self",
    "messages_update_own",
    "attachments_select_member",
    "attachments_insert_member",
    "reactions_select_member",
    "reactions_insert_self",
    "reactions_delete_self",
    "action_links_select_member",
    "action_links_insert_member",
    "notifications_select_own",
    "notifications_update_own",
    "notifications_delete_own",
    "notification_prefs_select_own",
    "notification_prefs_insert_own",
    "notification_prefs_update_own",
    "push_subs_select_own",
    "push_subs_insert_own",
    "push_subs_update_own",
    "push_subs_delete_own",
  ];
  const missingPolicies = expectedPolicies.filter((p) => !p4sql.includes(`create policy "${p}"`));
  record(
    "All 23 Phase 4 RLS policies declared in migration",
    missingPolicies.length === 0,
    missingPolicies.length ? `missing: ${missingPolicies.join(", ")}` : "23/23",
  );

  const rlsTables = phase4Tables.filter(
    (t) => !p4sql.includes(`alter table public.${t} enable row level security;`),
  );
  record(
    "RLS enabled on all 9 Phase 4 tables in migration",
    rlsTables.length === 0,
    rlsTables.length ? `missing: ${rlsTables.join(", ")}` : "9/9",
  );

  const expectedIndexes = [
    "idx_conversations_unique_group",
    "idx_conversations_unique_outing",
    "idx_conversations_last_message",
    "idx_conversation_members_user",
    "idx_messages_conversation_created",
    "idx_messages_reply_to",
    "idx_messages_sender",
    "idx_message_attachments_message",
    "idx_message_attachments_conversation",
    "idx_message_reactions_message",
    "idx_message_reactions_conversation",
    "idx_message_action_links_conversation",
    "idx_notifications_user_unread_created",
    "idx_push_subscriptions_user",
  ];
  const missingIndexes = expectedIndexes.filter(
    (i) => !p4sql.includes(`create index ${i}`) && !p4sql.includes(`create unique index ${i}`),
  );
  record(
    "All 14 Phase 4 indexes declared in migration",
    missingIndexes.length === 0,
    missingIndexes.length ? `missing: ${missingIndexes.join(", ")}` : "14/14",
  );

  const realtimeTables = ["messages", "message_reactions", "notifications"].filter(
    (t) => !p4sql.includes(`alter publication supabase_realtime add table public.${t}`),
  );
  record(
    "Realtime publication includes messages, message_reactions, notifications",
    realtimeTables.length === 0,
    realtimeTables.join(", ") || "3/3",
  );

  const expectedStoragePolicies = [
    "chat_media_member_read",
    "chat_media_member_insert",
    "chat_media_owner_delete",
  ];
  const missingStorage = expectedStoragePolicies.filter(
    (p) => !mediaSql.includes(`create policy "${p}"`),
  );
  record(
    "All 3 chat-media storage policies declared in migration",
    missingStorage.length === 0,
    missingStorage.join(", ") || "3/3",
  );
}

async function cleanup() {
  console.log("\n=== Cleanup ===");
  try {
    const convIds = [groupConvId, outingConvId].filter(Boolean);
    for (const convId of convIds) {
      const listed = await admin.storage.from("chat-media").list(convId);
      if ((listed.data ?? []).length > 0) {
        await admin.storage
          .from("chat-media")
          .remove((listed.data ?? []).map((f) => `${convId}/${f.name}`));
      }
    }
    if (mediaPaths.length > 0) {
      await admin.storage.from("chat-media").remove(mediaPaths);
    }
    if (groupId) {
      const { error } = await admin.from("groups").delete().eq("id", groupId);
      console.log("Test group deleted:", !error, error?.message ?? "");
    }
    for (const uid of [userA, userB, userC]) {
      if (!uid) continue;
      await admin.from("notifications").delete().eq("user_id", uid);
      await admin.from("push_subscriptions").delete().eq("user_id", uid);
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
