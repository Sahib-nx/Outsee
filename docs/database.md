# Database Schema & Security Design

## Phase 8 Migration File (Created, Pending Manual/CLI Application)

1. `20261224000008_phase8_voice_expiry_and_group_emoji.sql` — **Created, pending manual/CLI execution on Mumbai.**
   - Adds optional `emoji text` column (`check (emoji is null or char_length(trim(emoji)) between 1 and 16)`) on `public.groups`; existing groups with `NULL` continue working unchanged.
   - Adds `expires_at timestamptz`, `deleted_from_storage_at timestamptz`, `cleanup_attempts integer not null default 0`, and `cleanup_last_error text` on `public.message_attachments`, plus partial index `idx_message_attachments_voice_expires` (`where kind = 'audio' and expires_at is not null and deleted_from_storage_at is null`).
   - Backfills existing `kind = 'audio'` rows to `created_at + interval '48 hours'`.
   - Adds `BEFORE INSERT` trigger `trg_set_voice_attachment_expiry` forcing `expires_at = now() + interval '48 hours'` server-side for `kind = 'audio'` (`NULL` for all other attachment kinds).
   - Tightens `message_attachments_select_member` RLS policy so expired or deleted audio rows cannot be queried or signed even prior to cron sweep.
   - Includes commented Supabase Cron (`pg_cron` + `pg_net` + Supabase Vault) hourly schedule invoking `POST /api/cron/cleanup-voice` with `CRON_SECRET`.

## Phase 6 Migration File (Applied & Verified Live on Mumbai)

1. `20261224000007_phase6_intelligence.sql` — **Applied & verified live on Mumbai.** Adds nullable `destination_lat`/`destination_lng` columns, `outings_valid_coords` range check (`-90..90`, `-180..180`), and partial index `idx_outings_with_coords` on `public.outings`; creates `outing_stop_type` enum; creates RLS-protected `outing_stops` (member read/insert, creator/admin update/delete) and `outing_insight_dismissals` (owner-only read/insert/delete within outing membership). Live multi-account test verified creator/admin edits, non-admin cross-stop edit denial, outsider read/edit denial, `23514` coord constraint, and `is_outing_admin` RPC.

## Phase 5 Migration Files

1. `20261224000005_phase5_ai_companion.sql` — **Applied live on Mumbai.** Adds 3 enums (`ai_provider`, `ai_personality`, `ai_action_status`), 7 RLS-protected tables (`user_ai_preferences`, `ai_provider_credentials`, `group_ai_settings`, `ai_conversations`, `ai_messages`, `ai_usage_records`, `ai_action_proposals`). Encrypted BYOK credentials store AES-256-GCM ciphertext only and have zero direct client `SELECT` policies so raw blobs never leave the server.
2. `20261224000006_phase5_audit_remediation.sql` — **Created, pending manual/CLI application.** Fixes `ai_messages` cross-user insert RLS policy and updates default provider models (`gemini-3.5-flash-lite` / `nvidia/nemotron-3.5-lightning-30b-a3b`).

## Phase 4 Migration Files (Applied Live on Mumbai)

1. `20261224000003_phase4_social_and_realtime.sql` — Adds 5 enums, 9 RLS-protected tables (`conversations`, `conversation_members`, `messages`, `message_attachments`, `message_reactions`, `message_action_links`, `notifications`, `notification_preferences`, `push_subscriptions`), `is_conversation_member` / `get_or_create_group_conversation` / `get_or_create_outing_conversation` / `mark_conversation_read` RPCs, conversation preview sync trigger, and Supabase Realtime publication entries (`messages`, `message_reactions`, `notifications`).
2. `20261224000004_storage_chat_media.sql` — Adds private `chat-media` bucket (`public = false`, 15 MB max) scoped strictly to authorized conversation members via `<conversation_id>/...` folder policies and short-lived signed URLs.

## Phase 3 Migration Files (Created, Pending Application)

1. `20261224000001_phase3_planning_and_expenses.sql` — Adds `is_outing_member` / `is_outing_admin` helpers, 8 enums, 10 RLS-protected tables (`outing_checklists`, `outing_checklist_items`, `outing_equipment_items`, `outing_food_items`, `outing_tasks`, `outing_task_assignees`, `outing_expenses`, `outing_expense_payers`, `outing_expense_shares`, `outing_settlements`), composite/unique indexes, and atomic `record_outing_expense` / `record_outing_settlement` RPCs. All monetary values use exact integer minor units (`bigint`).
2. `20261224000002_storage_receipts.sql` — Adds private `receipts` Storage bucket (`public = false`, 5 MB max, JPG/PNG/WebP/PDF) with member-only folder policies served via short-lived signed URLs.

Phase 1 & 2 migrations (`20261223000001`–`20261223000003`) are **applied and verified live** on Mumbai (`ap-south-1`). Apply Phase 3 migrations in exact order via the Supabase SQL Editor or authenticated Supabase CLI.

## Migration Order & Dependencies (Phase 1–2)

1. `20261223000001_initial_schema.sql` — Enables `pgcrypto` (in `extensions`), creates enums, tables, indexes, `updated_at` triggers, and `handle_new_user()` trigger on `auth.users`.
2. `20261223000002_rls_and_functions.sql` — Depends on migration 1. Creates recursion-safe `SECURITY DEFINER` helpers, enables RLS on all tables, defines least-privilege policies using `(select auth.uid())` initPlan caching, and defines atomic RPCs.
3. `20261223000003_storage_avatars.sql` — Depends on migration 1 and Supabase `storage.buckets` / `storage.objects`. Configures the `avatars` bucket (2 MB max, JPG/PNG/WebP) with per-user folder policies.

## Tables

| Table               | Purpose                                                                                                                   | Key Constraints                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `profiles`          | Non-PII public-within-group profile (`display_name`, `avatar_url`, `bio`). Auth emails stay strictly inside `auth.users`. | PK/FK `auth.users(id)` `ON DELETE CASCADE`; HTTP(S) URL check; length checks                                                      |
| `groups`            | Adventure crews (`private` now, `public` ready for future discovery).                                                     | Unique `slug`; `visibility` enum; `created_by` `ON DELETE SET NULL`                                                               |
| `group_members`     | Role-based membership (`owner`, `admin`, `member`).                                                                       | `UNIQUE (group_id, user_id)`; mutations routed solely through RPCs                                                                |
| `group_invitations` | Safe invitations with SHA-256 hashed tokens and expiration.                                                               | Unique `token_hash` (64-char hex); partial unique `(group_id, invited_user_id)` while `pending`; role limited to `admin`/`member` |
| `outings`           | Group outings with activity types, date ranges, optional destination metadata, and status lifecycle.                      | `end_date >= proposed_date`; no single-payer columns; `destination_metadata jsonb`                                                |
| `outing_members`    | Outing participation & RSVP status (`going`, `maybe`, `declined`).                                                        | `UNIQUE (outing_id, user_id)`; ready for custom expense inclusion & checklists                                                    |

## Indexes

- `idx_groups_public_active` — partial index for future public community listing
- `idx_groups_created_by` — FK index
- `idx_group_members_user_joined` — fast "my groups" dashboard/list query
- `idx_group_members_group_role` — fast role checks & member lists
- `idx_group_invitations_pending_user` — partial unique preventing duplicate active invites
- `idx_group_invitations_invited_user_status` — fast pending invitation inbox
- `idx_group_invitations_group_status` — fast admin pending invites view
- `idx_outings_group_status_date` — fast group outing listing
- `idx_outings_upcoming_active` — partial index for upcoming planned/confirmed outings
- `idx_outings_created_by` — FK index
- `idx_outing_members_user_outing` & `idx_outing_members_outing_rsvp` — fast participant & RSVP queries

## RLS Policy Summary

- **Every table** has RLS enabled.
- `profiles`: visible only to self, shared-group members, inviters, and admins who invited the user. Users can insert/update only their own profile.
- `groups`: visible to members, pending invitees (unexpired), or active public groups. Only admins/owners can update; only owners can delete.
- `group_members`: readable by same-group members. Direct client `INSERT`/`UPDATE`/`DELETE` policies are intentionally omitted — all mutations execute through validated atomic RPCs to prevent self-promotion or leaving a group ownerless.
- `group_invitations`: readable by the invited user or group admins/owners. Only admins/owners may revoke pending invites directly; creation and accept/reject run via atomic RPCs.
- `outings`: strictly scoped to group members for read and create; editable by creator or group admin/owner; deletable by group admin/owner.
- `outing_members`: readable by group members; users manage their own RSVP row inside groups they belong to.

## Target Project & Migration Status

- **Region**: South Asia (Mumbai) — `ap-south-1`
- **Project URL**: `https://xpwlzrbsmtzjkfnumaxy.supabase.co`
- **Current status (2026-12-23)**: **Pending manual/CLI execution.** Live probe confirmed `0/6` Phase 1 tables and `0` storage buckets exist yet because neither Supabase CLI access token (`SUPABASE_ACCESS_TOKEN`) nor database password (`SUPABASE_DB_PASSWORD` / `DATABASE_URL`) is available in this environment.
- **Hardening applied in Phase 2 prior to execution**:
  - `public.set_updated_at()` now pins `set search_path = public`.
  - `is_group_member(uuid)`, `get_group_role(uuid)`, and `is_group_admin(uuid)` no longer accept arbitrary `p_user_id` arguments (eliminating cross-user membership probing).
  - `update_group_member_role` now checks `v_caller_role is distinct from 'owner'` to close the PL/pgSQL `NULL <> 'owner'` bypass bug for non-members.
  - All RPC and helper functions explicitly revoke `EXECUTE` from both `public` and `anon`.

## Safe Migration Procedure

1. Open the Supabase SQL Editor for `xpwlzrbsmtzjkfnumaxy` (or authenticate Supabase CLI with `npx supabase login` and `npx supabase link --project-ref xpwlzrbsmtzjkfnumaxy`).
2. Run the three migrations in exact order:
   1. `supabase/migrations/20261223000001_initial_schema.sql`
   2. `supabase/migrations/20261223000002_rls_and_functions.sql`
   3. `supabase/migrations/20261223000003_storage_avatars.sql`
3. Re-run `node scripts/verify-supabase.mjs` to confirm all 6 tables and the `avatars` storage bucket exist.
