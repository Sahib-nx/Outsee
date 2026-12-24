-- Outsee Phase 1: Security Functions, RLS Policies & Atomic RPCs
-- Migration: 20261223000002_rls_and_functions.sql
-- Dependencies: 20261223000001_initial_schema.sql

-- ---------------------------------------------------------------------------
-- Security-definer membership helpers (prevents recursive RLS evaluation)
-- ---------------------------------------------------------------------------
-- Scoped strictly to auth.uid() so authenticated callers cannot probe other users' memberships.
create or replace function public.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = (select auth.uid())
  );
$$;

create or replace function public.get_group_role(p_group_id uuid)
returns public.group_role
language sql
stable
security definer
set search_path = public
as $$
  select gm.role
  from public.group_members gm
  where gm.group_id = p_group_id
    and gm.user_id = (select auth.uid())
  limit 1;
$$;

create or replace function public.is_group_admin(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = (select auth.uid())
      and gm.role in ('owner', 'admin')
  );
$$;

create or replace function public.can_view_profile(p_target_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_target_id = (select auth.uid())
    or exists (
      select 1
      from public.group_members me
      join public.group_members other on other.group_id = me.group_id
      where me.user_id = (select auth.uid())
        and other.user_id = p_target_id
    )
    or exists (
      select 1
      from public.group_invitations gi
      where gi.invited_user_id = (select auth.uid())
        and gi.invited_by = p_target_id
    )
    or exists (
      select 1
      from public.group_invitations gi
      join public.group_members gm on gm.group_id = gi.group_id
      where gm.user_id = (select auth.uid())
        and gm.role in ('owner', 'admin')
        and gi.invited_user_id = p_target_id
    );
$$;

revoke all on function public.is_group_member(uuid) from public, anon;
revoke all on function public.get_group_role(uuid) from public, anon;
revoke all on function public.is_group_admin(uuid) from public, anon;
revoke all on function public.can_view_profile(uuid) from public, anon;

grant execute on function public.is_group_member(uuid) to authenticated;
grant execute on function public.get_group_role(uuid) to authenticated;
grant execute on function public.is_group_admin(uuid) to authenticated;
grant execute on function public.can_view_profile(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Enable Row Level Security on every table
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_invitations enable row level security;
alter table public.outings enable row level security;
alter table public.outing_members enable row level security;

-- ---------------------------------------------------------------------------
-- profiles policies
-- ---------------------------------------------------------------------------
create policy "profiles_select_visible"
  on public.profiles for select
  to authenticated
  using (public.can_view_profile(id));

create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (id = (select auth.uid()));

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- groups policies
-- ---------------------------------------------------------------------------
create policy "groups_select_member_or_invited_or_public"
  on public.groups for select
  to authenticated
  using (
    public.is_group_member(id)
    or (visibility = 'public' and archived_at is null)
    or exists (
      select 1
      from public.group_invitations gi
      where gi.group_id = groups.id
        and gi.invited_user_id = (select auth.uid())
        and gi.status = 'pending'
        and gi.expires_at > now()
    )
  );

create policy "groups_insert_authenticated"
  on public.groups for insert
  to authenticated
  with check (created_by = (select auth.uid()));

create policy "groups_update_admin"
  on public.groups for update
  to authenticated
  using (public.is_group_admin(id))
  with check (public.is_group_admin(id));

create policy "groups_delete_owner"
  on public.groups for delete
  to authenticated
  using (public.get_group_role(id) = 'owner');

-- ---------------------------------------------------------------------------
-- group_members policies (mutations routed through atomic RPCs for safety)
-- ---------------------------------------------------------------------------
create policy "group_members_select_same_group"
  on public.group_members for select
  to authenticated
  using (public.is_group_member(group_id));

-- No direct client insert/update/delete policies: enforced through security-definer RPCs
-- so users cannot self-promote roles or leave a group without an owner.

-- ---------------------------------------------------------------------------
-- group_invitations policies
-- ---------------------------------------------------------------------------
create policy "group_invitations_select_relevant"
  on public.group_invitations for select
  to authenticated
  using (
    invited_user_id = (select auth.uid())
    or public.is_group_admin(group_id)
  );

create policy "group_invitations_update_revoke_admin"
  on public.group_invitations for update
  to authenticated
  using (
    public.is_group_admin(group_id)
    and status = 'pending'
  )
  with check (
    public.is_group_admin(group_id)
    and status = 'revoked'
  );

-- ---------------------------------------------------------------------------
-- outings policies
-- ---------------------------------------------------------------------------
create policy "outings_select_group_member"
  on public.outings for select
  to authenticated
  using (public.is_group_member(group_id));

create policy "outings_insert_group_member"
  on public.outings for insert
  to authenticated
  with check (
    public.is_group_member(group_id)
    and created_by = (select auth.uid())
  );

create policy "outings_update_creator_or_admin"
  on public.outings for update
  to authenticated
  using (
    public.is_group_member(group_id)
    and (
      created_by = (select auth.uid())
      or public.is_group_admin(group_id)
    )
  )
  with check (
    public.is_group_member(group_id)
    and (
      created_by = (select auth.uid())
      or public.is_group_admin(group_id)
    )
  );

create policy "outings_delete_admin"
  on public.outings for delete
  to authenticated
  using (public.is_group_admin(group_id));

-- ---------------------------------------------------------------------------
-- outing_members policies
-- ---------------------------------------------------------------------------
create policy "outing_members_select_group_member"
  on public.outing_members for select
  to authenticated
  using (
    exists (
      select 1
      from public.outings o
      where o.id = outing_members.outing_id
        and public.is_group_member(o.group_id)
    )
  );

create policy "outing_members_insert_self_in_group"
  on public.outing_members for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.outings o
      where o.id = outing_members.outing_id
        and public.is_group_member(o.group_id)
    )
  );

create policy "outing_members_update_self"
  on public.outing_members for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "outing_members_delete_self_or_admin"
  on public.outing_members for delete
  to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1
      from public.outings o
      where o.id = outing_members.outing_id
        and public.is_group_admin(o.group_id)
    )
  );

-- ---------------------------------------------------------------------------
-- Atomic RPC functions
-- ---------------------------------------------------------------------------

-- 1. Create a group and assign caller as owner atomically
create or replace function public.create_group_with_owner(
  p_name text,
  p_description text default null,
  p_visibility public.group_visibility default 'private'
)
returns public.groups
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_clean_name text := trim(coalesce(p_name, ''));
  v_base_slug text;
  v_slug text;
  v_group public.groups;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if char_length(v_clean_name) < 2 or char_length(v_clean_name) > 80 then
    raise exception 'Group name must be between 2 and 80 characters' using errcode = '22023';
  end if;

  v_base_slug := regexp_replace(lower(v_clean_name), '[^a-z0-9]+', '-', 'g');
  v_base_slug := trim(both '-' from left(v_base_slug, 72));
  if v_base_slug = '' then
    v_base_slug := 'group';
  end if;
  v_slug := v_base_slug || '-' || substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 8);

  insert into public.groups (name, slug, description, visibility, created_by)
  values (
    v_clean_name,
    v_slug,
    nullif(trim(coalesce(p_description, '')), ''),
    p_visibility,
    v_user_id
  )
  returning * into v_group;

  insert into public.group_members (group_id, user_id, role)
  values (v_group.id, v_user_id, 'owner');

  return v_group;
end;
$$;

-- 2. Invite a registered user by email (anti-enumeration safe response)
create or replace function public.invite_user_by_email(
  p_group_id uuid,
  p_email text,
  p_role public.group_role default 'member',
  p_message text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_caller uuid := auth.uid();
  v_target_user_id uuid;
  v_normalized_email text := lower(trim(coalesce(p_email, '')));
  v_raw_token text;
  v_token_hash text;
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not public.is_group_admin(p_group_id) then
    raise exception 'Only group owners and admins can invite members' using errcode = '42501';
  end if;

  if p_role not in ('admin', 'member') then
    raise exception 'Invitations may only grant admin or member roles' using errcode = '22023';
  end if;

  if v_normalized_email = '' or position('@' in v_normalized_email) = 0 then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;

  -- Lookup inside auth.users (never exposed directly to client)
  select u.id into v_target_user_id
  from auth.users u
  where lower(u.email) = v_normalized_email
  limit 1;

  -- Neutral response when account is not registered to prevent email enumeration
  if v_target_user_id is null then
    return jsonb_build_object(
      'status', 'processed',
      'message', 'If a registered Outsee account uses that email, an invitation has been sent.'
    );
  end if;

  if exists (
    select 1
    from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = v_target_user_id
  ) then
    return jsonb_build_object(
      'status', 'already_member',
      'message', 'That person is already a member of this group.'
    );
  end if;

  if exists (
    select 1
    from public.group_invitations gi
    where gi.group_id = p_group_id
      and gi.invited_user_id = v_target_user_id
      and gi.status = 'pending'
      and gi.expires_at > now()
  ) then
    return jsonb_build_object(
      'status', 'already_invited',
      'message', 'A pending invitation already exists for this user.'
    );
  end if;

  v_raw_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := encode(extensions.digest(v_raw_token, 'sha256'), 'hex');

  insert into public.group_invitations (
    group_id,
    invited_by,
    invited_user_id,
    token_hash,
    role,
    status,
    message,
    expires_at
  )
  values (
    p_group_id,
    v_caller,
    v_target_user_id,
    v_token_hash,
    p_role,
    'pending',
    nullif(trim(coalesce(p_message, '')), ''),
    now() + interval '14 days'
  );

  return jsonb_build_object(
    'status', 'processed',
    'message', 'If a registered Outsee account uses that email, an invitation has been sent.'
  );
end;
$$;

-- 3. Accept or reject a pending group invitation
create or replace function public.respond_to_group_invitation(
  p_invitation_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_inv public.group_invitations;
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_inv
  from public.group_invitations
  where id = p_invitation_id
    and invited_user_id = v_caller
  for update;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;

  if v_inv.status <> 'pending' then
    raise exception 'Invitation has already been handled' using errcode = '22023';
  end if;

  if v_inv.expires_at <= now() then
    update public.group_invitations
    set status = 'expired', responded_at = now()
    where id = v_inv.id;
    raise exception 'Invitation has expired' using errcode = '22023';
  end if;

  if p_accept then
    insert into public.group_members (group_id, user_id, role)
    values (v_inv.group_id, v_caller, v_inv.role)
    on conflict (group_id, user_id) do nothing;

    update public.group_invitations
    set status = 'accepted', responded_at = now()
    where id = v_inv.id;

    return jsonb_build_object('status', 'accepted', 'group_id', v_inv.group_id);
  else
    update public.group_invitations
    set status = 'rejected', responded_at = now()
    where id = v_inv.id;

    return jsonb_build_object('status', 'rejected', 'group_id', v_inv.group_id);
  end if;
end;
$$;

-- 4. Safely leave a group (prevents leaving the group without an owner)
create or replace function public.leave_group(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_role public.group_role;
  v_owner_count integer;
  v_member_count integer;
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select role into v_role
  from public.group_members
  where group_id = p_group_id and user_id = v_caller
  for update;

  if not found then
    raise exception 'You are not a member of this group' using errcode = 'P0002';
  end if;

  if v_role = 'owner' then
    select count(*) into v_owner_count
    from public.group_members
    where group_id = p_group_id and role = 'owner';

    select count(*) into v_member_count
    from public.group_members
    where group_id = p_group_id;

    if v_owner_count <= 1 and v_member_count > 1 then
      raise exception 'Transfer ownership to another member before leaving this group' using errcode = '22023';
    end if;
  end if;

  delete from public.group_members
  where group_id = p_group_id and user_id = v_caller;

  return jsonb_build_object('status', 'left', 'group_id', p_group_id);
end;
$$;

-- 5. Update a member role (owner only for ownership transfer / admin changes)
create or replace function public.update_group_member_role(
  p_group_id uuid,
  p_target_user_id uuid,
  p_new_role public.group_role
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_caller_role public.group_role;
  v_target_role public.group_role;
  v_owner_count integer;
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_caller_role := public.get_group_role(p_group_id);
  if v_caller_role is distinct from 'owner' then
    raise exception 'Only group owners can change member roles' using errcode = '42501';
  end if;

  select role into v_target_role
  from public.group_members
  where group_id = p_group_id and user_id = p_target_user_id
  for update;

  if not found then
    raise exception 'Target member not found' using errcode = 'P0002';
  end if;

  if v_target_role = 'owner' and p_new_role <> 'owner' then
    select count(*) into v_owner_count
    from public.group_members
    where group_id = p_group_id and role = 'owner';

    if v_owner_count <= 1 then
      raise exception 'A group must have at least one owner' using errcode = '22023';
    end if;
  end if;

  update public.group_members
  set role = p_new_role
  where group_id = p_group_id and user_id = p_target_user_id;

  return jsonb_build_object('status', 'updated', 'role', p_new_role);
end;
$$;

revoke all on function public.create_group_with_owner(text, text, public.group_visibility) from public, anon;
revoke all on function public.invite_user_by_email(uuid, text, public.group_role, text) from public, anon;
revoke all on function public.respond_to_group_invitation(uuid, boolean) from public, anon;
revoke all on function public.leave_group(uuid) from public, anon;
revoke all on function public.update_group_member_role(uuid, uuid, public.group_role) from public, anon;

grant execute on function public.create_group_with_owner(text, text, public.group_visibility) to authenticated;
grant execute on function public.invite_user_by_email(uuid, text, public.group_role, text) to authenticated;
grant execute on function public.respond_to_group_invitation(uuid, boolean) to authenticated;
grant execute on function public.leave_group(uuid) to authenticated;
grant execute on function public.update_group_member_role(uuid, uuid, public.group_role) to authenticated;
