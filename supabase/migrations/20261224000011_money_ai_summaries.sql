-- Outsee Step 2: Optional group-owner-controlled AI money summaries
-- Migration: 20261224000011_money_ai_summaries.sql
-- STATUS: AUTHORED LOCALLY — DO NOT APPLY AUTOMATICALLY.
-- Dependencies: 20261224000005_phase5_ai_companion.sql,
--               20261224000010_money_splits.sql

-- 1. Opt-in toggle on group_ai_settings (OFF by default; only group owner can enable)
alter table public.group_ai_settings
  add column if not exists money_ai_summary_enabled boolean not null default false;

-- Owner-only RPC so non-owner admins cannot turn on the owner's AI key directly via PostgREST
create or replace function public.set_group_money_ai_summary_enabled(
  p_group_id uuid,
  p_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
begin
  if v_caller is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if not exists (
    select 1
    from public.group_members
    where group_id = p_group_id
      and user_id = v_caller
      and role = 'owner'
  ) then
    raise exception 'Only the group owner can change AI money summary settings.'
      using errcode = '42501';
  end if;

  insert into public.group_ai_settings (group_id, money_ai_summary_enabled, updated_by)
  values (p_group_id, coalesce(p_enabled, false), v_caller)
  on conflict (group_id) do update
    set money_ai_summary_enabled = coalesce(p_enabled, false),
        updated_by = v_caller,
        updated_at = now();

  return coalesce(p_enabled, false);
end;
$$;

revoke all on function public.set_group_money_ai_summary_enabled(uuid, boolean) from public, anon;
grant execute on function public.set_group_money_ai_summary_enabled(uuid, boolean) to authenticated;

-- 2. Prevent non-owner inserts/updates from flipping money_ai_summary_enabled on group_ai_settings
create or replace function public.guard_money_ai_summary_toggle()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
begin
  -- Allow service-role / definer contexts without a user JWT
  if v_caller is null then
    return new;
  end if;

  if tg_op = 'INSERT' and new.money_ai_summary_enabled = true then
    if not exists (
      select 1 from public.group_members
      where group_id = new.group_id and user_id = v_caller and role = 'owner'
    ) then
      raise exception 'Only the group owner can enable AI money summaries.' using errcode = '42501';
    end if;
  elsif tg_op = 'UPDATE' and new.money_ai_summary_enabled is distinct from old.money_ai_summary_enabled then
    if not exists (
      select 1 from public.group_members
      where group_id = new.group_id and user_id = v_caller and role = 'owner'
    ) then
      raise exception 'Only the group owner can change AI money summary settings.' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_money_ai_summary_toggle on public.group_ai_settings;
create trigger trg_guard_money_ai_summary_toggle
  before insert or update on public.group_ai_settings
  for each row execute function public.guard_money_ai_summary_toggle();

-- 3. Cached AI money summary row (strictly one row per outing)
create table if not exists public.outing_money_summaries (
  outing_id uuid primary key references public.outings(id) on delete cascade,
  input_hash text not null check (char_length(input_hash) = 64),
  summary text check (summary is null or char_length(summary) <= 800),
  status text not null check (status in ('pending', 'ready', 'failed')),
  provider public.ai_provider,
  model text check (model is null or char_length(model) <= 120),
  generated_by uuid references public.profiles(id) on delete set null,
  claimed_at timestamptz,
  generated_at timestamptz,
  error_code text check (error_code is null or char_length(error_code) <= 64),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_outing_money_summaries_updated_at on public.outing_money_summaries;
create trigger trg_outing_money_summaries_updated_at
  before update on public.outing_money_summaries
  for each row execute function public.set_updated_at();

alter table public.outing_money_summaries enable row level security;

drop policy if exists "outing_money_summaries_select_member" on public.outing_money_summaries;
create policy "outing_money_summaries_select_member"
  on public.outing_money_summaries
  for select to authenticated
  using (public.is_outing_member(outing_id));

grant select on public.outing_money_summaries to authenticated;
revoke all on public.outing_money_summaries from anon;
revoke insert, update, delete, truncate on public.outing_money_summaries from authenticated;

-- 4. Publish summary updates over Realtime so viewers update with Money refetches
do $$
begin
  alter publication supabase_realtime add table public.outing_money_summaries;
exception when duplicate_object then null;
end $$;
