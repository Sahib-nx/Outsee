-- Outsee Phase 1: Initial Database Schema
-- Migration: 20261223000001_initial_schema.sql
-- Dependencies: Supabase auth schema (auth.users), pgcrypto extension

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.group_visibility as enum ('private', 'public');
create type public.group_role as enum ('owner', 'admin', 'member');
create type public.invitation_status as enum (
  'pending',
  'accepted',
  'rejected',
  'revoked',
  'expired'
);
create type public.outing_activity_type as enum (
  'trekking',
  'picnic',
  'camping',
  'road_trip',
  'cycling',
  'other'
);
create type public.outing_status as enum (
  'planned',
  'confirmed',
  'completed',
  'cancelled',
  'archived'
);
create type public.outing_rsvp_status as enum ('going', 'maybe', 'declined');

-- ---------------------------------------------------------------------------
-- Shared timestamp helper (minimal trigger footprint)
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- User profiles (strictly non-PII; auth emails remain in auth.users)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 80),
  avatar_url text check (
    avatar_url is null
    or (char_length(avatar_url) <= 500 and avatar_url ~ '^https?://')
  ),
  bio text check (bio is null or char_length(bio) <= 240),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Groups (supports both private groups now and public communities later)
create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' and char_length(slug) <= 100),
  description text check (description is null or char_length(description) <= 500),
  visibility public.group_visibility not null default 'private',
  avatar_url text check (
    avatar_url is null
    or (char_length(avatar_url) <= 500 and avatar_url ~ '^https?://')
  ),
  created_by uuid references public.profiles(id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Group memberships
create table public.group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.group_role not null default 'member',
  joined_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (group_id, user_id)
);

-- Group invitations (raw tokens are never stored; only SHA-256 hex digest)
create table public.group_invitations (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  invited_by uuid references public.profiles(id) on delete set null,
  invited_user_id uuid references public.profiles(id) on delete cascade,
  token_hash text not null unique check (char_length(token_hash) = 64),
  role public.group_role not null default 'member' check (role in ('admin', 'member')),
  status public.invitation_status not null default 'pending',
  message text check (message is null or char_length(message) <= 280),
  expires_at timestamptz not null default (now() + interval '14 days'),
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Outings (intentionally free of single-payer assumptions for future multi-payer expenses)
create table public.outings (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  title text not null check (char_length(trim(title)) between 2 and 120),
  description text check (description is null or char_length(description) <= 2000),
  activity_type public.outing_activity_type not null default 'trekking',
  status public.outing_status not null default 'planned',
  proposed_date date,
  end_date date,
  destination_name text check (destination_name is null or char_length(destination_name) <= 160),
  destination_metadata jsonb not null default '{}'::jsonb,
  currency_code text check (currency_code is null or currency_code ~ '^[A-Z]{3}$'),
  cancelled_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outings_valid_date_range check (
    end_date is null or proposed_date is null or end_date >= proposed_date
  )
);

-- Outing participation (ready for RSVPs, checklists, and custom expense inclusion)
create table public.outing_members (
  id uuid primary key default gen_random_uuid(),
  outing_id uuid not null references public.outings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  rsvp_status public.outing_rsvp_status not null default 'going',
  role text not null default 'participant' check (role in ('organizer', 'participant')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (outing_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Indexes (FK coverage + hot query paths)
-- ---------------------------------------------------------------------------
create index idx_groups_public_active
  on public.groups (created_at desc)
  where visibility = 'public' and archived_at is null;

create index idx_groups_created_by on public.groups (created_by);

create index idx_group_members_user_joined
  on public.group_members (user_id, joined_at desc);

create index idx_group_members_group_role
  on public.group_members (group_id, role);

create unique index idx_group_invitations_pending_user
  on public.group_invitations (group_id, invited_user_id)
  where status = 'pending' and invited_user_id is not null;

create index idx_group_invitations_invited_user_status
  on public.group_invitations (invited_user_id, status, created_at desc);

create index idx_group_invitations_group_status
  on public.group_invitations (group_id, status, created_at desc);

create index idx_outings_group_status_date
  on public.outings (group_id, status, proposed_date asc nulls last, created_at desc);

create index idx_outings_upcoming_active
  on public.outings (proposed_date asc)
  where status in ('planned', 'confirmed') and archived_at is null;

create index idx_outings_created_by on public.outings (created_by);

create index idx_outing_members_user_outing
  on public.outing_members (user_id, outing_id);

create index idx_outing_members_outing_rsvp
  on public.outing_members (outing_id, rsvp_status);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create trigger trg_groups_updated_at
  before update on public.groups
  for each row execute function public.set_updated_at();

create trigger trg_group_members_updated_at
  before update on public.group_members
  for each row execute function public.set_updated_at();

create trigger trg_group_invitations_updated_at
  before update on public.group_invitations
  for each row execute function public.set_updated_at();

create trigger trg_outings_updated_at
  before update on public.outings
  for each row execute function public.set_updated_at();

create trigger trg_outing_members_updated_at
  before update on public.outing_members
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Auth user signup -> profile creation
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_display_name text;
begin
  v_display_name := nullif(trim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), '');
  if v_display_name is null then
    v_display_name := nullif(split_part(coalesce(new.email, ''), '@', 1), '');
  end if;
  if v_display_name is null then
    v_display_name := 'Explorer';
  end if;

  insert into public.profiles (id, display_name)
  values (new.id, left(v_display_name, 80))
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
