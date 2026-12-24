-- Outsee Step 3: Owner-only deletion for outings & groups + member-only deleted tombstones
-- Migration: 20261224000012_delete_outings_and_groups.sql
-- STATUS: AUTHORED LOCALLY — DO NOT APPLY AUTOMATICALLY.
-- Dependencies: 20261223000002_rls_and_functions.sql,
--               20261224000010_money_splits.sql,
--               20261224000011_money_ai_summaries.sql

-- ---------------------------------------------------------------------------
-- 1. Enforce strict owner-only deletion on outings at the database RLS layer.
--    Previously `outings_delete_admin` allowed admins to delete outings.
--    Groups already enforce owner-only delete via `groups_delete_owner`.
-- ---------------------------------------------------------------------------
drop policy if exists "outings_delete_admin" on public.outings;
drop policy if exists "outings_delete_owner" on public.outings;

create policy "outings_delete_owner"
  on public.outings
  for delete to authenticated
  using (public.is_outing_owner(id));

-- Verify groups DELETE remains strictly owner-only (idempotent)
drop policy if exists "groups_delete_owner" on public.groups;
create policy "groups_delete_owner"
  on public.groups
  for delete to authenticated
  using (public.get_group_role(id) = 'owner');

-- ---------------------------------------------------------------------------
-- 2. Privacy-preserving tombstones so former members viewing a deleted outing
--    or group see "This was deleted" with a way back.
--    Non-members/anonymous callers still get HTTP 404 (zero existence leak).
-- ---------------------------------------------------------------------------
create table if not exists public.deleted_records (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('group', 'outing')),
  entity_id uuid not null,
  group_id uuid,
  title text check (title is null or char_length(title) <= 140),
  member_ids uuid[] not null default '{}'::uuid[],
  deleted_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz not null default now(),
  unique (entity_type, entity_id)
);

create index if not exists idx_deleted_records_entity
  on public.deleted_records (entity_type, entity_id);

alter table public.deleted_records enable row level security;

drop policy if exists "deleted_records_select_former_member" on public.deleted_records;
create policy "deleted_records_select_former_member"
  on public.deleted_records
  for select to authenticated
  using ((select auth.uid()) = any(member_ids));

grant select on public.deleted_records to authenticated;
revoke all on public.deleted_records from anon;
revoke insert, update, delete, truncate on public.deleted_records from authenticated;
