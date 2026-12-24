-- Outsee Money: outing-level equal split snapshots, owner-only splitting,
-- own-expense editing, stale-split settlement guard, and Realtime publication.
-- Migration: 20261224000010_money_splits.sql
-- Dependencies: 20261224000001_phase3_planning_and_expenses.sql,
--               20261224000003_phase4_social_and_realtime.sql

-- ---------------------------------------------------------------------------
-- Strict outing owner check (group role = 'owner' only; not admin/creator)
-- ---------------------------------------------------------------------------
create or replace function public.is_outing_owner(p_outing_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.outings o
    join public.group_members gm on gm.group_id = o.group_id
    where o.id = p_outing_id
      and gm.user_id = (select auth.uid())
      and gm.role = 'owner'
  );
$$;

revoke all on function public.is_outing_owner(uuid) from public, anon;
grant execute on function public.is_outing_owner(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Receipt path validation: must live under receipts/<outing_id>/<filename>
-- ---------------------------------------------------------------------------
create or replace function public.is_valid_outing_receipt_path(
  p_outing_id uuid,
  p_receipt_path text
)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_receipt_path is not null
    and char_length(p_receipt_path) between 1 and 400
    and p_receipt_path = trim(p_receipt_path)
    and split_part(p_receipt_path, '/', 1) = p_outing_id::text
    and split_part(p_receipt_path, '/', 2) <> ''
    and split_part(p_receipt_path, '/', 3) = ''
    and position('..' in p_receipt_path) = 0
    and position(chr(92) in p_receipt_path) = 0;
$$;

revoke all on function public.is_valid_outing_receipt_path(uuid, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Latest owner split snapshot per outing
-- ---------------------------------------------------------------------------
create table public.outing_expense_splits (
  outing_id uuid primary key references public.outings(id) on delete cascade,
  total_minor bigint not null check (total_minor > 0),
  currency_code text not null default 'INR' check (currency_code ~ '^[A-Z]{3}$'),
  member_count integer not null check (member_count > 0),
  shares jsonb not null check (
    jsonb_typeof(shares) = 'array' and jsonb_array_length(shares) > 0
  ),
  split_by uuid references public.profiles(id) on delete set null,
  split_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_outing_expense_splits_updated_at
  before update on public.outing_expense_splits
  for each row execute function public.set_updated_at();

alter table public.outing_expense_splits enable row level security;

create policy "expense_splits_select_member" on public.outing_expense_splits
  for select to authenticated using (public.is_outing_member(outing_id));

grant select on public.outing_expense_splits to authenticated;
revoke all on public.outing_expense_splits from anon;
revoke insert, update, delete, truncate on public.outing_expense_splits from authenticated;

-- ---------------------------------------------------------------------------
-- 2. Stale split detection (total or group membership changed since split)
-- ---------------------------------------------------------------------------
create or replace function public.outing_expense_split_is_stale(p_outing_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.outing_expense_splits s
    where s.outing_id = p_outing_id
      and (
        s.total_minor <> coalesce(
          (
            select sum(e.amount_minor)::bigint
            from public.outing_expenses e
            where e.outing_id = p_outing_id
          ),
          0::bigint
        )
        or s.member_count <> coalesce(
          (
            select count(*)::int
            from public.outings o
            join public.group_members gm on gm.group_id = o.group_id
            where o.id = p_outing_id
          ),
          0
        )
        or (
          select array_agg(gm.user_id order by gm.user_id)
          from public.outings o
          join public.group_members gm on gm.group_id = o.group_id
          where o.id = p_outing_id
        ) is distinct from (
          select array_agg((el ->> 'user_id')::uuid order by (el ->> 'user_id')::uuid)
          from jsonb_array_elements(s.shares) el
        )
      )
  );
$$;

revoke all on function public.outing_expense_split_is_stale(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Atomic RPC: owner saves/replaces the current equal split snapshot
-- ---------------------------------------------------------------------------
create or replace function public.save_outing_expense_split(
  p_outing_id uuid,
  p_total_minor bigint,
  p_shares jsonb,
  p_currency_code text default 'INR'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_member_count integer;
  v_current_total bigint;
  v_currency text;
  v_share jsonb;
  v_user_id uuid;
  v_amt bigint;
  v_share_count integer := 0;
  v_share_sum bigint := 0;
  v_base bigint;
  v_remainder bigint;
  v_extra_count bigint := 0;
  v_seen uuid[] := array[]::uuid[];
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not public.is_outing_member(p_outing_id) then
    raise exception 'You do not have access to this outing' using errcode = '42501';
  end if;

  if not public.is_outing_owner(p_outing_id) then
    raise exception 'Only the group owner can split the total.'
      using errcode = '42501';
  end if;

  select count(*)::int
  into v_member_count
  from public.outings o
  join public.group_members gm on gm.group_id = o.group_id
  where o.id = p_outing_id;

  if v_member_count < 1 then
    raise exception 'This outing has no group members to split between.'
      using errcode = '22023';
  end if;

  select coalesce(sum(e.amount_minor), 0)::bigint
  into v_current_total
  from public.outing_expenses e
  where e.outing_id = p_outing_id;

  if v_current_total <= 0 then
    raise exception 'Add at least one expense before splitting.'
      using errcode = '22023';
  end if;

  if p_total_minor is null or p_total_minor <= 0 or p_total_minor <> v_current_total then
    raise exception 'Total changed. Split the latest total.'
      using errcode = '22023';
  end if;

  v_currency := coalesce(nullif(upper(trim(coalesce(p_currency_code, ''))), ''), 'INR');
  if v_currency !~ '^[A-Z]{3}$' then
    raise exception 'Invalid currency code.' using errcode = '22023';
  end if;

  if p_shares is null or jsonb_typeof(p_shares) <> 'array' then
    raise exception 'Split shares must be a JSON array.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_shares) <> v_member_count then
    raise exception 'Split must include every current group member.'
      using errcode = '22023';
  end if;

  v_base := v_current_total / v_member_count;
  v_remainder := v_current_total % v_member_count;

  for v_share in select * from jsonb_array_elements(p_shares) loop
    begin
      v_user_id := (v_share ->> 'user_id')::uuid;
      v_amt := (v_share ->> 'share_amount_minor')::bigint;
    exception when others then
      raise exception 'Invalid split share entry.' using errcode = '22023';
    end;

    if v_user_id is null or v_amt is null or v_amt < 0 then
      raise exception 'Invalid split share entry.' using errcode = '22023';
    end if;

    if not exists (
      select 1
      from public.outings o
      join public.group_members gm on gm.group_id = o.group_id
      where o.id = p_outing_id and gm.user_id = v_user_id
    ) then
      raise exception 'Split shares must only include current group members.'
        using errcode = '22023';
    end if;

    if v_user_id = any(v_seen) then
      raise exception 'Duplicate member in split.' using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_user_id);

    if v_amt = v_base + 1 then
      v_extra_count := v_extra_count + 1;
    elsif v_amt <> v_base then
      raise exception 'Split shares must be equal.' using errcode = '22023';
    end if;

    v_share_sum := v_share_sum + v_amt;
    v_share_count := v_share_count + 1;
  end loop;

  if v_share_count <> v_member_count or v_share_sum <> v_current_total then
    raise exception 'Shares must add up exactly to the total.'
      using errcode = '22023';
  end if;

  if v_extra_count <> v_remainder then
    raise exception 'Shares must add up exactly to the total.'
      using errcode = '22023';
  end if;

  insert into public.outing_expense_splits (
    outing_id, total_minor, currency_code, member_count,
    shares, split_by, split_at, updated_at
  )
  values (
    p_outing_id, v_current_total, v_currency, v_member_count,
    p_shares, v_caller, now(), now()
  )
  on conflict (outing_id) do update
  set total_minor = excluded.total_minor,
      currency_code = excluded.currency_code,
      member_count = excluded.member_count,
      shares = excluded.shares,
      split_by = excluded.split_by,
      split_at = excluded.split_at,
      updated_at = now();

  return p_outing_id;
end;
$$;

revoke all on function public.save_outing_expense_split(uuid, bigint, jsonb, text)
  from public, anon;
grant execute on function public.save_outing_expense_split(uuid, bigint, jsonb, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Re-define expense creation RPC with receipt path ownership validation
-- ---------------------------------------------------------------------------
create or replace function public.record_outing_expense(
  p_outing_id uuid,
  p_description text,
  p_amount_minor bigint,
  p_currency_code text,
  p_category public.expense_category,
  p_split_method public.expense_split_method,
  p_expense_date date,
  p_receipt_path text,
  p_notes text,
  p_payers jsonb,
  p_shares jsonb,
  p_client_request_id text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_group_id uuid;
  v_expense_id uuid;
  v_payer_sum bigint := 0;
  v_share_sum bigint := 0;
  v_payer jsonb;
  v_share jsonb;
  v_user_id uuid;
  v_amt bigint;
  v_receipt_path text;
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not public.is_outing_member(p_outing_id) then
    raise exception 'You do not have access to this outing' using errcode = '42501';
  end if;

  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'Expense amount must be greater than zero' using errcode = '22023';
  end if;

  if p_client_request_id is not null then
    select id into v_expense_id
    from public.outing_expenses
    where client_request_id = p_client_request_id;
    if found then
      return v_expense_id;
    end if;
  end if;

  select group_id into v_group_id from public.outings where id = p_outing_id;
  if v_group_id is null then
    raise exception 'Outing not found' using errcode = 'P0002';
  end if;

  v_receipt_path := nullif(trim(coalesce(p_receipt_path, '')), '');
  if v_receipt_path is not null
    and not public.is_valid_outing_receipt_path(p_outing_id, v_receipt_path) then
    raise exception 'Receipt path must belong to this outing.' using errcode = '22023';
  end if;

  -- Validate payer JSON array and sum === p_amount_minor
  if jsonb_typeof(p_payers) <> 'array' or jsonb_array_length(p_payers) = 0 then
    raise exception 'At least one payer is required' using errcode = '22023';
  end if;
  for v_payer in select * from jsonb_array_elements(p_payers) loop
    v_user_id := (v_payer ->> 'user_id')::uuid;
    v_amt := (v_payer ->> 'amount_minor')::bigint;
    if v_amt is null or v_amt <= 0 then
      raise exception 'Each payer amount must be positive' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.group_members gm where gm.group_id = v_group_id and gm.user_id = v_user_id
    ) then
      raise exception 'All payers must belong to this outing group' using errcode = '22023';
    end if;
    v_payer_sum := v_payer_sum + v_amt;
  end loop;
  if v_payer_sum <> p_amount_minor then
    raise exception 'Payer contributions must equal the total expense amount' using errcode = '22023';
  end if;

  -- Validate shares JSON array and sum === p_amount_minor
  if jsonb_typeof(p_shares) <> 'array' or jsonb_array_length(p_shares) = 0 then
    raise exception 'At least one participant share is required' using errcode = '22023';
  end if;
  for v_share in select * from jsonb_array_elements(p_shares) loop
    v_user_id := (v_share ->> 'user_id')::uuid;
    v_amt := coalesce((v_share ->> 'share_amount_minor')::bigint, 0);
    if v_amt < 0 then
      raise exception 'Share amounts cannot be negative' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.group_members gm where gm.group_id = v_group_id and gm.user_id = v_user_id
    ) then
      raise exception 'All split participants must belong to this outing group' using errcode = '22023';
    end if;
    v_share_sum := v_share_sum + v_amt;
  end loop;
  if v_share_sum <> p_amount_minor then
    raise exception 'Participant shares must equal the total expense amount' using errcode = '22023';
  end if;

  insert into public.outing_expenses (
    outing_id, description, amount_minor, currency_code, category, split_method,
    expense_date, receipt_path, notes, client_request_id, created_by, updated_by
  )
  values (
    p_outing_id,
    trim(p_description),
    p_amount_minor,
    coalesce(nullif(upper(trim(p_currency_code)), ''), 'INR'),
    p_category,
    p_split_method,
    coalesce(p_expense_date, current_date),
    v_receipt_path,
    nullif(trim(coalesce(p_notes, '')), ''),
    p_client_request_id,
    v_caller,
    v_caller
  )
  returning id into v_expense_id;

  insert into public.outing_expense_payers (expense_id, outing_id, user_id, amount_minor)
  select
    v_expense_id,
    p_outing_id,
    (el ->> 'user_id')::uuid,
    (el ->> 'amount_minor')::bigint
  from jsonb_array_elements(p_payers) el;

  insert into public.outing_expense_shares (expense_id, outing_id, user_id, share_amount_minor, percentage, is_included)
  select
    v_expense_id,
    p_outing_id,
    (el ->> 'user_id')::uuid,
    coalesce((el ->> 'share_amount_minor')::bigint, 0),
    nullif(el ->> 'percentage', '')::numeric(7, 4),
    coalesce((el ->> 'is_included')::boolean, true)
  from jsonb_array_elements(p_shares) el;

  return v_expense_id;
end;
$$;

revoke all on function public.record_outing_expense(
  uuid, text, bigint, text, public.expense_category, public.expense_split_method,
  date, text, text, jsonb, jsonb, text
) from public, anon;
grant execute on function public.record_outing_expense(
  uuid, text, bigint, text, public.expense_category, public.expense_split_method,
  date, text, text, jsonb, jsonb, text
) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Atomic RPC: creator edits their own self-paid expense
-- ---------------------------------------------------------------------------
create or replace function public.update_outing_expense(
  p_expense_id uuid,
  p_outing_id uuid,
  p_description text,
  p_amount_minor bigint,
  p_category public.expense_category,
  p_expense_date date,
  p_receipt_path text,
  p_notes text,
  p_shares jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_created_by uuid;
  v_payer_count integer;
  v_self_payer_count integer;
  v_member_count integer;
  v_share jsonb;
  v_user_id uuid;
  v_amt bigint;
  v_share_sum bigint := 0;
  v_share_count integer := 0;
  v_base bigint;
  v_remainder bigint;
  v_extra_count bigint := 0;
  v_seen uuid[] := array[]::uuid[];
  v_receipt_path text;
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not public.is_outing_member(p_outing_id) then
    raise exception 'You do not have access to this outing' using errcode = '42501';
  end if;

  select e.created_by
  into v_created_by
  from public.outing_expenses e
  where e.id = p_expense_id and e.outing_id = p_outing_id;

  if not found then
    raise exception 'Expense not found' using errcode = 'P0002';
  end if;

  if v_created_by is distinct from v_caller then
    raise exception 'Only the member who added this expense can edit it.'
      using errcode = '42501';
  end if;

  if p_description is null or char_length(trim(p_description)) not between 2 and 160 then
    raise exception 'Enter a description between 2 and 160 characters.'
      using errcode = '22023';
  end if;

  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'Expense amount must be greater than zero' using errcode = '22023';
  end if;

  v_receipt_path := nullif(trim(coalesce(p_receipt_path, '')), '');
  if v_receipt_path is not null
    and not public.is_valid_outing_receipt_path(p_outing_id, v_receipt_path) then
    raise exception 'Receipt path must belong to this outing.' using errcode = '22023';
  end if;

  select
    count(*)::int,
    (count(*) filter (where p.user_id = v_caller))::int
  into v_payer_count, v_self_payer_count
  from public.outing_expense_payers p
  where p.expense_id = p_expense_id;

  if v_payer_count <> 1 or v_self_payer_count <> 1 then
    raise exception 'Only self-paid expenses can be edited here.' using errcode = '22023';
  end if;

  select count(*)::int
  into v_member_count
  from public.outings o
  join public.group_members gm on gm.group_id = o.group_id
  where o.id = p_outing_id;

  if p_shares is null
    or jsonb_typeof(p_shares) <> 'array'
    or jsonb_array_length(p_shares) <> v_member_count then
    raise exception 'Shares must include every current group member.'
      using errcode = '22023';
  end if;

  v_base := p_amount_minor / v_member_count;
  v_remainder := p_amount_minor % v_member_count;

  for v_share in select * from jsonb_array_elements(p_shares) loop
    begin
      v_user_id := (v_share ->> 'user_id')::uuid;
      v_amt := (v_share ->> 'share_amount_minor')::bigint;
    exception when others then
      raise exception 'Invalid split share entry.' using errcode = '22023';
    end;

    if v_user_id is null or v_amt is null or v_amt < 0 then
      raise exception 'Invalid split share entry.' using errcode = '22023';
    end if;

    if not exists (
      select 1
      from public.outings o
      join public.group_members gm on gm.group_id = o.group_id
      where o.id = p_outing_id and gm.user_id = v_user_id
    ) then
      raise exception 'Shares must only include current group members.'
        using errcode = '22023';
    end if;

    if v_user_id = any(v_seen) then
      raise exception 'Duplicate member in split.' using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_user_id);

    if v_amt = v_base + 1 then
      v_extra_count := v_extra_count + 1;
    elsif v_amt <> v_base then
      raise exception 'Split shares must be equal.' using errcode = '22023';
    end if;

    v_share_sum := v_share_sum + v_amt;
    v_share_count := v_share_count + 1;
  end loop;

  if v_share_count <> v_member_count or v_share_sum <> p_amount_minor then
    raise exception 'Participant shares must equal the total expense amount'
      using errcode = '22023';
  end if;

  if v_extra_count <> v_remainder then
    raise exception 'Participant shares must equal the total expense amount'
      using errcode = '22023';
  end if;

  update public.outing_expenses
  set description = trim(p_description),
      amount_minor = p_amount_minor,
      category = coalesce(p_category, category),
      expense_date = coalesce(p_expense_date, expense_date),
      receipt_path = coalesce(v_receipt_path, receipt_path),
      notes = coalesce(p_notes, notes),
      split_method = 'equal',
      updated_by = v_caller
  where id = p_expense_id and outing_id = p_outing_id;

  delete from public.outing_expense_payers where expense_id = p_expense_id;
  insert into public.outing_expense_payers (expense_id, outing_id, user_id, amount_minor)
  values (p_expense_id, p_outing_id, v_caller, p_amount_minor);

  delete from public.outing_expense_shares where expense_id = p_expense_id;
  insert into public.outing_expense_shares (
    expense_id, outing_id, user_id, share_amount_minor, percentage, is_included
  )
  select
    p_expense_id,
    p_outing_id,
    (el ->> 'user_id')::uuid,
    (el ->> 'share_amount_minor')::bigint,
    null,
    true
  from jsonb_array_elements(p_shares) el;

  return p_expense_id;
end;
$$;

revoke all on function public.update_outing_expense(
  uuid, uuid, text, bigint, public.expense_category, date, text, text, jsonb
) from public, anon;
grant execute on function public.update_outing_expense(
  uuid, uuid, text, bigint, public.expense_category, date, text, text, jsonb
) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Re-define settlement RPC: current members, outing-scoped idempotency,
--    and stale-split guard
-- ---------------------------------------------------------------------------
create or replace function public.record_outing_settlement(
  p_outing_id uuid,
  p_from_user_id uuid,
  p_to_user_id uuid,
  p_amount_minor bigint,
  p_currency_code text,
  p_idempotency_key text,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_settlement_id uuid;
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not public.is_outing_member(p_outing_id) then
    raise exception 'You do not have access to this outing' using errcode = '42501';
  end if;

  if v_caller not in (p_from_user_id, p_to_user_id) and not public.is_outing_admin(p_outing_id) then
    raise exception 'Only involved members or outing admins can record a settlement' using errcode = '42501';
  end if;

  if p_from_user_id = p_to_user_id then
    raise exception 'Payer and recipient must be different members' using errcode = '22023';
  end if;

  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'Settlement amount must be greater than zero' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.outings o
    join public.group_members gm on gm.group_id = o.group_id
    where o.id = p_outing_id and gm.user_id = p_from_user_id
  ) or not exists (
    select 1
    from public.outings o
    join public.group_members gm on gm.group_id = o.group_id
    where o.id = p_outing_id and gm.user_id = p_to_user_id
  ) then
    raise exception 'Both payer and recipient must be current members of this outing.'
      using errcode = '22023';
  end if;

  select id into v_settlement_id
  from public.outing_settlements
  where outing_id = p_outing_id
    and idempotency_key = p_idempotency_key;
  if found then
    return v_settlement_id;
  end if;

  if public.outing_expense_split_is_stale(p_outing_id) then
    raise exception 'Total or members changed. Ask the group owner to split again before settling.'
      using errcode = '22023';
  end if;

  insert into public.outing_settlements (
    outing_id, from_user_id, to_user_id, amount_minor, currency_code,
    status, notes, idempotency_key, settled_by
  )
  values (
    p_outing_id,
    p_from_user_id,
    p_to_user_id,
    p_amount_minor,
    coalesce(nullif(upper(trim(p_currency_code)), ''), 'INR'),
    'settled',
    nullif(trim(coalesce(p_notes, '')), ''),
    p_idempotency_key,
    v_caller
  )
  returning id into v_settlement_id;

  return v_settlement_id;
end;
$$;

revoke all on function public.record_outing_settlement(
  uuid, uuid, uuid, bigint, text, text, text
) from public, anon;
grant execute on function public.record_outing_settlement(
  uuid, uuid, uuid, bigint, text, text, text
) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Supabase Realtime publication for live Money updates
-- ---------------------------------------------------------------------------
-- DELETE events are not outing-filterable; clients subscribe to deletes
-- without a filter and refetch this outing's Money data. Default replica
-- identity is sufficient because deletes are handled by refetch.
do $$
begin
  alter publication supabase_realtime add table public.outing_expenses;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.outing_expense_payers;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.outing_expense_shares;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.outing_settlements;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.outing_expense_splits;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.group_members;
exception when duplicate_object then null;
end $$;
