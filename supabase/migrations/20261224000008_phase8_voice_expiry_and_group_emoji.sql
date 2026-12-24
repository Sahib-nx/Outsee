-- Outsee Phase 8: 48-hour voice message expiry + optional group emoji
-- Migration: 20261224000008_phase8_voice_expiry_and_group_emoji.sql
-- Dependencies: 20261223000001–20261224000007
-- NOTE: Creating this migration file does NOT apply it to the live database.
-- Apply manually via Supabase SQL Editor or authenticated CLI (`supabase db push`).

-- ---------------------------------------------------------------------------
-- 1. Optional group emoji (existing groups with NULL continue working unchanged)
-- ---------------------------------------------------------------------------
alter table public.groups
  add column if not exists emoji text;

alter table public.groups
  drop constraint if exists groups_emoji_length;
alter table public.groups
  add constraint groups_emoji_length
  check (emoji is null or (char_length(trim(emoji)) between 1 and 16));

-- ---------------------------------------------------------------------------
-- 2. Server-enforced 48-hour voice attachment expiry & cleanup tracking
-- ---------------------------------------------------------------------------
alter table public.message_attachments
  add column if not exists expires_at timestamptz,
  add column if not exists deleted_from_storage_at timestamptz,
  add column if not exists cleanup_attempts integer not null default 0,
  add column if not exists cleanup_last_error text;

alter table public.message_attachments
  drop constraint if exists message_attachments_cleanup_attempts_nonneg;
alter table public.message_attachments
  add constraint message_attachments_cleanup_attempts_nonneg
  check (cleanup_attempts >= 0);

-- Backfill existing audio attachments that have no expiry yet (48h from creation)
update public.message_attachments
set expires_at = created_at + interval '48 hours'
where kind = 'audio' and expires_at is null;

-- Partial index so scheduled cleanup only scans pending expired audio rows
create index if not exists idx_message_attachments_voice_expires
  on public.message_attachments (expires_at asc)
  where kind = 'audio' and expires_at is not null and deleted_from_storage_at is null;

-- Server-side trigger: ALWAYS force expires_at = now() + 48 hours for audio attachments.
-- Clients cannot bypass or extend the retention period by supplying a custom timestamp.
create or replace function public.set_voice_attachment_expiry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind = 'audio' then
    new.expires_at := now() + interval '48 hours';
  else
    new.expires_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_set_voice_attachment_expiry on public.message_attachments;
create trigger trg_set_voice_attachment_expiry
  before insert on public.message_attachments
  for each row execute function public.set_voice_attachment_expiry();

revoke all on function public.set_voice_attachment_expiry() from public, anon;

-- ---------------------------------------------------------------------------
-- 3. RLS enforcement: expired voice recordings cannot be queried/signed by members
-- ---------------------------------------------------------------------------
drop policy if exists "message_attachments_select_member" on public.message_attachments;
create policy "message_attachments_select_member" on public.message_attachments
  for select to authenticated
  using (
    public.is_conversation_member(conversation_id)
    and (
      kind <> 'audio'
      or (
        deleted_from_storage_at is null
        and (expires_at is null or expires_at > now())
      )
    )
  );

-- Note on message deletion / audio retention:
-- Text messages, images, videos, receipts, and documents are NEVER given expires_at
-- and are completely untouched by voice cleanup.

-- ---------------------------------------------------------------------------
-- 4. Optional Supabase Cron schedule (run manually in SQL Editor once CRON_SECRET
--    and your deployed app URL are stored in Supabase Vault):
--
--   select vault.create_secret('https://your-outsee-domain.com', 'outsee_app_url');
--   select vault.create_secret('<your-random-CRON_SECRET>', 'outsee_cron_secret');
--
--   select cron.schedule(
--     'outsee-cleanup-expired-voice-hourly',
--     '0 * * * *',
--     $$
--       select net.http_post(
--         url := (select decrypted_secret from vault.decrypted_secrets where name = 'outsee_app_url')
--                || '/api/cron/cleanup-voice',
--         headers := jsonb_build_object(
--           'Content-Type', 'application/json',
--           'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'outsee_cron_secret')
--         ),
--         body := '{}'::jsonb
--       );
--     $$
--   );
-- ---------------------------------------------------------------------------
