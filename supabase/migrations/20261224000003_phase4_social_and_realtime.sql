-- Outsee Phase 4: Social Features, Real-Time Chat, Voice/Media Metadata, Notifications & Web Push
-- Migration: 20261224000003_phase4_social_and_realtime.sql
-- Dependencies: 20261223000001–20261224000002

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.conversation_scope as enum ('group', 'outing');
create type public.message_kind as enum ('text', 'voice', 'media', 'system');
create type public.attachment_kind as enum ('image', 'video', 'audio', 'document');
create type public.notification_type as enum (
  'message',
  'reply',
  'mention',
  'group_invite',
  'outing_update',
  'task_assigned',
  'checklist_update',
  'expense_update'
);
create type public.message_action_type as enum (
  'checklist_item',
  'equipment_item',
  'food_item',
  'task',
  'expense_draft'
);

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  scope public.conversation_scope not null,
  group_id uuid not null references public.groups(id) on delete cascade,
  outing_id uuid references public.outings(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  last_message_at timestamptz,
  last_message_preview text check (last_message_preview is null or char_length(last_message_preview) <= 160),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversations_scope_consistency check (
    (scope = 'group' and outing_id is null)
    or (scope = 'outing' and outing_id is not null)
  )
);

create unique index idx_conversations_unique_group
  on public.conversations (group_id) where scope = 'group';
create unique index idx_conversations_unique_outing
  on public.conversations (outing_id) where scope = 'outing';
create index idx_conversations_last_message
  on public.conversations (last_message_at desc nulls last);

create table public.conversation_members (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  muted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (conversation_id, user_id)
);

create index idx_conversation_members_user
  on public.conversation_members (user_id, conversation_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  kind public.message_kind not null default 'text',
  body text check (body is null or char_length(body) <= 4000),
  reply_to_id uuid references public.messages(id) on delete set null,
  client_request_id text unique check (client_request_id is null or char_length(client_request_id) <= 80),
  metadata jsonb not null default '{}'::jsonb,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_messages_conversation_created
  on public.messages (conversation_id, created_at desc);
create index idx_messages_reply_to
  on public.messages (reply_to_id) where reply_to_id is not null;
create index idx_messages_sender
  on public.messages (sender_id);

create table public.message_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  kind public.attachment_kind not null,
  storage_path text not null check (char_length(storage_path) <= 400),
  file_name text not null check (char_length(trim(file_name)) between 1 and 180),
  mime_type text not null check (char_length(mime_type) <= 100),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 15728640),
  duration_seconds numeric(8, 2) check (duration_seconds is null or duration_seconds >= 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  created_at timestamptz not null default now()
);

create index idx_message_attachments_message
  on public.message_attachments (message_id);
create index idx_message_attachments_conversation
  on public.message_attachments (conversation_id);

create table public.message_reactions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  unique (message_id, user_id, emoji)
);

create index idx_message_reactions_message
  on public.message_reactions (message_id);
create index idx_message_reactions_conversation
  on public.message_reactions (conversation_id);

-- Preserves origin reference and prevents duplicate conversions from the same message
create table public.message_action_links (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  outing_id uuid references public.outings(id) on delete cascade,
  action_type public.message_action_type not null,
  target_id uuid,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (message_id, action_type)
);

create index idx_message_action_links_conversation
  on public.message_action_links (conversation_id, message_id);

-- Notifications & Preferences
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type public.notification_type not null,
  title text not null check (char_length(trim(title)) between 1 and 140),
  body text check (body is null or char_length(body) <= 300),
  href text check (href is null or (char_length(href) <= 300 and href like '/%')),
  actor_id uuid references public.profiles(id) on delete set null,
  entity_id uuid,
  is_read boolean not null default false,
  read_at timestamptz,
  dedupe_key text unique check (dedupe_key is null or char_length(dedupe_key) <= 120),
  created_at timestamptz not null default now()
);

create index idx_notifications_user_unread_created
  on public.notifications (user_id, is_read, created_at desc);

create table public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  messages_enabled boolean not null default true,
  replies_mentions_enabled boolean not null default true,
  invites_enabled boolean not null default true,
  outing_updates_enabled boolean not null default true,
  tasks_enabled boolean not null default true,
  expenses_enabled boolean not null default true,
  push_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique check (char_length(endpoint) <= 1000 and endpoint ~ '^https://'),
  p256dh text not null check (char_length(p256dh) between 16 and 200),
  auth text not null check (char_length(auth) between 8 and 100),
  user_agent text check (user_agent is null or char_length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index idx_push_subscriptions_user
  on public.push_subscriptions (user_id);

-- ---------------------------------------------------------------------------
-- Security-definer authorization helpers (strictly scoped to auth.uid())
-- ---------------------------------------------------------------------------
create or replace function public.is_conversation_member(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.conversations c
    join public.group_members gm on gm.group_id = c.group_id
    where c.id = p_conversation_id
      and gm.user_id = (select auth.uid())
  );
$$;

create or replace function public.get_or_create_group_conversation(p_group_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_conv_id uuid;
  v_title text;
begin
  if v_caller is null or not public.is_group_member(p_group_id) then
    raise exception 'You do not have access to this group conversation' using errcode = '42501';
  end if;

  select id into v_conv_id
  from public.conversations
  where group_id = p_group_id and scope = 'group'
  limit 1;

  if v_conv_id is null then
    select name into v_title from public.groups where id = p_group_id;
    insert into public.conversations (scope, group_id, title)
    values ('group', p_group_id, coalesce(v_title, 'Group chat'))
    on conflict (group_id) where scope = 'group' do nothing
    returning id into v_conv_id;

    if v_conv_id is null then
      select id into v_conv_id
      from public.conversations
      where group_id = p_group_id and scope = 'group'
      limit 1;
    end if;
  end if;

  insert into public.conversation_members (conversation_id, user_id)
  values (v_conv_id, v_caller)
  on conflict (conversation_id, user_id) do nothing;

  return v_conv_id;
end;
$$;

create or replace function public.get_or_create_outing_conversation(p_outing_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_group_id uuid;
  v_title text;
  v_conv_id uuid;
begin
  if v_caller is null or not public.is_outing_member(p_outing_id) then
    raise exception 'You do not have access to this outing conversation' using errcode = '42501';
  end if;

  select id into v_conv_id
  from public.conversations
  where outing_id = p_outing_id and scope = 'outing'
  limit 1;

  if v_conv_id is null then
    select group_id, title into v_group_id, v_title from public.outings where id = p_outing_id;
    insert into public.conversations (scope, group_id, outing_id, title)
    values ('outing', v_group_id, p_outing_id, coalesce(v_title, 'Outing chat'))
    on conflict (outing_id) where scope = 'outing' do nothing
    returning id into v_conv_id;

    if v_conv_id is null then
      select id into v_conv_id
      from public.conversations
      where outing_id = p_outing_id and scope = 'outing'
      limit 1;
    end if;
  end if;

  insert into public.conversation_members (conversation_id, user_id)
  values (v_conv_id, v_caller)
  on conflict (conversation_id, user_id) do nothing;

  return v_conv_id;
end;
$$;

create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
begin
  if v_caller is null or not public.is_conversation_member(p_conversation_id) then
    raise exception 'You do not have access to this conversation' using errcode = '42501';
  end if;

  insert into public.conversation_members (conversation_id, user_id, last_read_at)
  values (p_conversation_id, v_caller, now())
  on conflict (conversation_id, user_id)
  do update set last_read_at = now(), updated_at = now();
end;
$$;

-- Trigger: maintain conversation last_message metadata atomically for fast inbox reads
create or replace function public.sync_conversation_last_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_preview text;
begin
  if new.deleted_at is not null then
    v_preview := 'Message deleted';
  elsif new.kind = 'voice' then
    v_preview := 'Voice message';
  elsif new.kind = 'media' then
    v_preview := coalesce(nullif(left(trim(coalesce(new.body, '')), 120), ''), 'Shared an attachment');
  else
    v_preview := left(trim(coalesce(new.body, '')), 140);
  end if;

  update public.conversations
  set
    last_message_at = greatest(coalesce(last_message_at, new.created_at), new.created_at),
    last_message_preview = v_preview,
    updated_at = now()
  where id = new.conversation_id;

  return new;
end;
$$;

create trigger trg_messages_sync_conversation
  after insert on public.messages
  for each row execute function public.sync_conversation_last_message();

create trigger trg_conversations_updated_at
  before update on public.conversations
  for each row execute function public.set_updated_at();
create trigger trg_conversation_members_updated_at
  before update on public.conversation_members
  for each row execute function public.set_updated_at();
create trigger trg_messages_updated_at
  before update on public.messages
  for each row execute function public.set_updated_at();
create trigger trg_notification_preferences_updated_at
  before update on public.notification_preferences
  for each row execute function public.set_updated_at();

revoke all on function public.is_conversation_member(uuid) from public, anon;
revoke all on function public.get_or_create_group_conversation(uuid) from public, anon;
revoke all on function public.get_or_create_outing_conversation(uuid) from public, anon;
revoke all on function public.mark_conversation_read(uuid) from public, anon;

grant execute on function public.is_conversation_member(uuid) to authenticated;
grant execute on function public.get_or_create_group_conversation(uuid) to authenticated;
grant execute on function public.get_or_create_outing_conversation(uuid) to authenticated;
grant execute on function public.mark_conversation_read(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security on every Phase 4 table
-- ---------------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.message_attachments enable row level security;
alter table public.message_reactions enable row level security;
alter table public.message_action_links enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.push_subscriptions enable row level security;

create policy "conversations_select_member" on public.conversations
  for select to authenticated using (public.is_conversation_member(id));

create policy "conversation_members_select_member" on public.conversation_members
  for select to authenticated using (public.is_conversation_member(conversation_id));
create policy "conversation_members_update_self" on public.conversation_members
  for update to authenticated
  using (user_id = (select auth.uid()) and public.is_conversation_member(conversation_id))
  with check (user_id = (select auth.uid()));

create policy "messages_select_member" on public.messages
  for select to authenticated using (public.is_conversation_member(conversation_id));
create policy "messages_insert_member_self" on public.messages
  for insert to authenticated
  with check (
    public.is_conversation_member(conversation_id)
    and sender_id = (select auth.uid())
  );
create policy "messages_update_own" on public.messages
  for update to authenticated
  using (
    public.is_conversation_member(conversation_id)
    and sender_id = (select auth.uid())
  )
  with check (sender_id = (select auth.uid()));

create policy "attachments_select_member" on public.message_attachments
  for select to authenticated using (public.is_conversation_member(conversation_id));
create policy "attachments_insert_member" on public.message_attachments
  for insert to authenticated
  with check (
    public.is_conversation_member(conversation_id)
    and exists (
      select 1 from public.messages m
      where m.id = message_attachments.message_id
        and m.sender_id = (select auth.uid())
    )
  );

create policy "reactions_select_member" on public.message_reactions
  for select to authenticated using (public.is_conversation_member(conversation_id));
create policy "reactions_insert_self" on public.message_reactions
  for insert to authenticated
  with check (
    public.is_conversation_member(conversation_id)
    and user_id = (select auth.uid())
  );
create policy "reactions_delete_self" on public.message_reactions
  for delete to authenticated
  using (
    public.is_conversation_member(conversation_id)
    and user_id = (select auth.uid())
  );

create policy "action_links_select_member" on public.message_action_links
  for select to authenticated using (public.is_conversation_member(conversation_id));
create policy "action_links_insert_member" on public.message_action_links
  for insert to authenticated
  with check (
    public.is_conversation_member(conversation_id)
    and created_by = (select auth.uid())
  );

-- Notifications strictly private to owner
create policy "notifications_select_own" on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
create policy "notifications_update_own" on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "notifications_delete_own" on public.notifications
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "notification_prefs_select_own" on public.notification_preferences
  for select to authenticated using (user_id = (select auth.uid()));
create policy "notification_prefs_insert_own" on public.notification_preferences
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "notification_prefs_update_own" on public.notification_preferences
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "push_subs_select_own" on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "push_subs_insert_own" on public.push_subscriptions
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "push_subs_update_own" on public.push_subscriptions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "push_subs_delete_own" on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Enable Supabase Realtime safely for messages, reactions & notifications
-- ---------------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.message_reactions;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null;
end $$;
