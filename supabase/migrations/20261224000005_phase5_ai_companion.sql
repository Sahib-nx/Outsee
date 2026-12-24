-- Outsee Phase 5: AI Companion (BYOK Encrypted Credentials, Preferences, Conversations, Usage & Proposals)
-- Migration: 20261224000005_phase5_ai_companion.sql
-- Dependencies: 20261223000001–20261224000004

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.ai_provider as enum ('gemini', 'nemotron');
create type public.ai_personality as enum ('playful', 'funny', 'respectful', 'serious', 'balanced');
create type public.ai_action_status as enum ('proposed', 'confirmed', 'rejected');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.user_ai_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  default_provider public.ai_provider not null default 'gemini',
  gemini_model text not null default 'gemini-3.8-flash' check (char_length(trim(gemini_model)) between 2 and 100),
  nemotron_model text not null default 'nvidia/nemotron-3-nano-30b-a3b' check (char_length(trim(nemotron_model)) between 2 and 120),
  personality public.ai_personality not null default 'balanced',
  updated_at timestamptz not null default now()
);

-- Encrypted BYOK credentials (AES-256-GCM ciphertext only; NO plaintext keys ever stored).
-- Direct SELECT by authenticated role is intentionally omitted so raw ciphertext never leaves the server.
create table public.ai_provider_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider public.ai_provider not null,
  key_ciphertext text not null,
  key_iv text not null,
  key_auth_tag text not null,
  key_last4 text not null check (char_length(key_last4) between 1 and 4),
  status text not null default 'untested' check (status in ('untested', 'connected', 'invalid', 'unavailable')),
  last_tested_at timestamptz,
  last_error_code text check (last_error_code is null or char_length(last_error_code) <= 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

create index idx_ai_credentials_user on public.ai_provider_credentials (user_id);

-- Per-group AI personality and participation setting
create table public.group_ai_settings (
  group_id uuid primary key references public.groups(id) on delete cascade,
  personality public.ai_personality not null default 'balanced',
  enabled_in_chat boolean not null default true,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Personal AI conversations (strictly private to owner)
create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  group_id uuid references public.groups(id) on delete set null,
  outing_id uuid references public.outings(id) on delete set null,
  provider public.ai_provider not null,
  model text not null check (char_length(trim(model)) between 2 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_ai_conversations_user_updated
  on public.ai_conversations (user_id, updated_at desc);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 16000),
  provider public.ai_provider,
  model text,
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  created_at timestamptz not null default now()
);

create index idx_ai_messages_conv_created
  on public.ai_messages (conversation_id, created_at asc);

-- Per-user AI usage & rate-limit records (no sensitive prompt bodies logged)
create table public.ai_usage_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider public.ai_provider not null,
  model text not null,
  context_type text not null check (context_type in ('personal', 'group', 'test')),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  status text not null check (status in ('ok', 'error', 'timeout', 'rate_limited')),
  error_code text,
  created_at timestamptz not null default now()
);

create index idx_ai_usage_user_created
  on public.ai_usage_records (user_id, created_at desc);

-- Structured AI-suggested actions requiring explicit user confirmation before execution
create table public.ai_action_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  outing_id uuid references public.outings(id) on delete cascade,
  ai_conversation_id uuid references public.ai_conversations(id) on delete set null,
  group_message_id uuid references public.messages(id) on delete set null,
  action_type text not null check (
    action_type in ('checklist_item', 'equipment_item', 'food_item', 'task', 'expense_draft', 'itinerary_note')
  ),
  payload jsonb not null default '{}'::jsonb,
  status public.ai_action_status not null default 'proposed',
  result_target_id uuid,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index idx_ai_proposals_user_status
  on public.ai_action_proposals (user_id, status, created_at desc);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create trigger trg_user_ai_prefs_updated_at
  before update on public.user_ai_preferences
  for each row execute function public.set_updated_at();
create trigger trg_ai_credentials_updated_at
  before update on public.ai_provider_credentials
  for each row execute function public.set_updated_at();
create trigger trg_group_ai_settings_updated_at
  before update on public.group_ai_settings
  for each row execute function public.set_updated_at();
create trigger trg_ai_conversations_updated_at
  before update on public.ai_conversations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security on every Phase 5 table
-- ---------------------------------------------------------------------------
alter table public.user_ai_preferences enable row level security;
alter table public.ai_provider_credentials enable row level security;
alter table public.group_ai_settings enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_usage_records enable row level security;
alter table public.ai_action_proposals enable row level security;

-- Preferences: owner only
create policy "ai_prefs_select_own" on public.user_ai_preferences
  for select to authenticated using (user_id = (select auth.uid()));
create policy "ai_prefs_insert_own" on public.user_ai_preferences
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "ai_prefs_update_own" on public.user_ai_preferences
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Credentials: ZERO direct client policies (all reads/writes happen strictly server-side
-- via server actions using encrypted AES-256-GCM material, returning masked metadata only).

-- Group AI settings: readable by members, editable by group admins/owners
create policy "group_ai_settings_select_member" on public.group_ai_settings
  for select to authenticated using (public.is_group_member(group_id));
create policy "group_ai_settings_insert_admin" on public.group_ai_settings
  for insert to authenticated with check (public.is_group_admin(group_id));
create policy "group_ai_settings_update_admin" on public.group_ai_settings
  for update to authenticated
  using (public.is_group_admin(group_id))
  with check (public.is_group_admin(group_id));

-- Personal AI conversations & messages: strictly private to owner
create policy "ai_conversations_select_own" on public.ai_conversations
  for select to authenticated using (user_id = (select auth.uid()));
create policy "ai_conversations_insert_own" on public.ai_conversations
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "ai_conversations_update_own" on public.ai_conversations
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "ai_conversations_delete_own" on public.ai_conversations
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "ai_messages_select_own" on public.ai_messages
  for select to authenticated using (user_id = (select auth.uid()));
create policy "ai_messages_insert_own" on public.ai_messages
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "ai_messages_delete_own" on public.ai_messages
  for delete to authenticated using (user_id = (select auth.uid()));

-- Usage records: owner can read own usage; writes happen strictly server-side
create policy "ai_usage_select_own" on public.ai_usage_records
  for select to authenticated using (user_id = (select auth.uid()));

-- Action proposals: strictly private to owner
create policy "ai_proposals_select_own" on public.ai_action_proposals
  for select to authenticated using (user_id = (select auth.uid()));
create policy "ai_proposals_insert_own" on public.ai_action_proposals
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "ai_proposals_update_own" on public.ai_action_proposals
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
