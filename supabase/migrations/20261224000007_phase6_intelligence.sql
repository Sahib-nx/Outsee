-- Outsee Phase 6: Smart Outing Intelligence (Coordinates, Multi-Stop Routes & Preparation Insights)
-- Migration: 20261224000007_phase6_intelligence.sql
-- Dependencies: 20261223000001–20261224000006

-- ---------------------------------------------------------------------------
-- 1. Optional destination coordinates on existing outings table (non-breaking)
-- ---------------------------------------------------------------------------
alter table public.outings
  add column if not exists destination_lat double precision,
  add column if not exists destination_lng double precision;

alter table public.outings
  drop constraint if exists outings_valid_coords;
alter table public.outings
  add constraint outings_valid_coords check (
    (destination_lat is null and destination_lng is null)
    or (
      destination_lat is not null
      and destination_lng is not null
      and destination_lat between -90 and 90
      and destination_lng between -180 and 180
    )
  );

create index if not exists idx_outings_with_coords
  on public.outings (group_id)
  where destination_lat is not null and destination_lng is not null;

-- ---------------------------------------------------------------------------
-- 2. Enums
-- ---------------------------------------------------------------------------
do $$
begin
  create type public.outing_stop_type as enum (
    'meeting_point',
    'trailhead',
    'campsite',
    'viewpoint',
    'fuel',
    'food',
    'destination',
    'other'
  );
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Multiple outing stops / meeting points / trailheads / campsites
-- ---------------------------------------------------------------------------
create table if not exists public.outing_stops (
  id uuid primary key default gen_random_uuid(),
  outing_id uuid not null references public.outings(id) on delete cascade,
  label text not null check (char_length(trim(label)) between 1 and 120),
  stop_type public.outing_stop_type not null default 'meeting_point',
  address text check (address is null or char_length(address) <= 240),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  sort_order integer not null default 0,
  notes text check (notes is null or char_length(notes) <= 300),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_outing_stops_outing_order
  on public.outing_stops (outing_id, sort_order asc, created_at asc);

drop trigger if exists trg_outing_stops_updated_at on public.outing_stops;
create trigger trg_outing_stops_updated_at
  before update on public.outing_stops
  for each row execute function public.set_updated_at();

alter table public.outing_stops enable row level security;

drop policy if exists "outing_stops_select_member" on public.outing_stops;
create policy "outing_stops_select_member" on public.outing_stops
  for select to authenticated
  using (public.is_outing_member(outing_id));

drop policy if exists "outing_stops_insert_member" on public.outing_stops;
create policy "outing_stops_insert_member" on public.outing_stops
  for insert to authenticated
  with check (
    public.is_outing_member(outing_id)
    and created_by = (select auth.uid())
  );

drop policy if exists "outing_stops_update_creator_or_admin" on public.outing_stops;
create policy "outing_stops_update_creator_or_admin" on public.outing_stops
  for update to authenticated
  using (
    public.is_outing_member(outing_id)
    and (created_by = (select auth.uid()) or public.is_outing_admin(outing_id))
  )
  with check (
    public.is_outing_member(outing_id)
    and (created_by = (select auth.uid()) or public.is_outing_admin(outing_id))
  );

drop policy if exists "outing_stops_delete_creator_or_admin" on public.outing_stops;
create policy "outing_stops_delete_creator_or_admin" on public.outing_stops
  for delete to authenticated
  using (
    public.is_outing_member(outing_id)
    and (created_by = (select auth.uid()) or public.is_outing_admin(outing_id))
  );

-- ---------------------------------------------------------------------------
-- 4. Per-user dismissed deterministic preparation insights
-- ---------------------------------------------------------------------------
create table if not exists public.outing_insight_dismissals (
  id uuid primary key default gen_random_uuid(),
  outing_id uuid not null references public.outings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  insight_key text not null check (char_length(trim(insight_key)) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (outing_id, user_id, insight_key)
);

create index if not exists idx_insight_dismissals_outing_user
  on public.outing_insight_dismissals (outing_id, user_id);

alter table public.outing_insight_dismissals enable row level security;

drop policy if exists "insight_dismissals_select_own" on public.outing_insight_dismissals;
create policy "insight_dismissals_select_own" on public.outing_insight_dismissals
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and public.is_outing_member(outing_id)
  );

drop policy if exists "insight_dismissals_insert_own" on public.outing_insight_dismissals;
create policy "insight_dismissals_insert_own" on public.outing_insight_dismissals
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.is_outing_member(outing_id)
  );

drop policy if exists "insight_dismissals_delete_own" on public.outing_insight_dismissals;
create policy "insight_dismissals_delete_own" on public.outing_insight_dismissals
  for delete to authenticated
  using (user_id = (select auth.uid()));
