import { timingSafeEqual } from "node:crypto";
import { getServerAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

function isAuthorizedCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < 16) return false;

  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const token = match?.[1]?.trim();
  if (!token) return false;

  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Idempotent server-only cleanup endpoint for expired voice attachments (>48h).
 * Invoked hourly by Supabase Cron (pg_cron + pg_net + Vault) or a secure scheduler.
 *
 * Guarantees:
 * - Strictly touches `kind = 'audio'` rows where `expires_at <= now()`.
 * - Deletes Storage objects BEFORE marking DB rows cleaned up (safe retry on partial failure).
 * - Never touches text messages, images, videos, receipts, or documents.
 * - Never logs audio content or secrets.
 */
export async function POST(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const admin = getServerAdminClient();
  if (!admin) {
    return Response.json({ error: "Server storage client unavailable." }, { status: 503 });
  }

  const nowIso = new Date().toISOString();
  const { data: expired, error: queryError } = await admin
    .from("message_attachments")
    .select("id, message_id, storage_path, cleanup_attempts")
    .eq("kind", "audio")
    .lte("expires_at", nowIso)
    .is("deleted_from_storage_at", null)
    .order("expires_at", { ascending: true })
    .limit(100);

  if (queryError) {
    // Graceful if migration 000008 hasn't been applied yet
    return Response.json(
      { ok: false, error: "Could not query expired voice attachments." },
      { status: 500 },
    );
  }

  const rows = expired ?? [];
  if (rows.length === 0) {
    return Response.json({ ok: true, scanned: 0, deleted: 0, failed: 0 });
  }

  let deleted = 0;
  let failed = 0;

  for (const row of rows) {
    const attempts = (row.cleanup_attempts ?? 0) + 1;
    try {
      const { error: removeError } = await admin.storage
        .from("chat-media")
        .remove([row.storage_path]);

      // Treat missing object ("not found") as already removed for idempotency
      const alreadyGone =
        removeError && /not\s*found|no such object/i.test(removeError.message ?? "");

      if (removeError && !alreadyGone) {
        failed += 1;
        await admin
          .from("message_attachments")
          .update({
            cleanup_attempts: attempts,
            cleanup_last_error: removeError.message.slice(0, 180),
          })
          .eq("id", row.id);
        continue;
      }

      // Only delete attachment metadata AFTER storage deletion succeeded
      const { error: delError } = await admin
        .from("message_attachments")
        .delete()
        .eq("id", row.id)
        .eq("kind", "audio");

      if (delError) {
        // Fallback: mark deleted_from_storage_at so it won't be retried redundantly
        await admin
          .from("message_attachments")
          .update({
            deleted_from_storage_at: new Date().toISOString(),
            cleanup_attempts: attempts,
            cleanup_last_error: delError.message.slice(0, 180),
          })
          .eq("id", row.id);
      }

      deleted += 1;
    } catch (err) {
      failed += 1;
      await admin
        .from("message_attachments")
        .update({
          cleanup_attempts: attempts,
          cleanup_last_error: (err instanceof Error ? err.message : "unknown_error").slice(0, 180),
        })
        .eq("id", row.id);
    }
  }

  return Response.json({ ok: true, scanned: rows.length, deleted, failed });
}
