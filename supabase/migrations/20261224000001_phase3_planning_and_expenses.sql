-- Outsee Phase 3: Outing Preparation, Checklists, Equipment, Food, Tasks & Multi-Payer Expenses
-- Migration: 20261224000001_phase3_planning_and_expenses.sql
-- Dependencies: 20261223000001_initial_schema.sql, 20261223000002_rls_and_functions.sql

-- ---------------------------------------------------------------------------
-- Security-definer outing membership helpers (scoped strictly to auth.uid())
-- ---------------------------------------------------------------------------
create or replace function public.is_outing_member(p_outing_id uuid)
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
  );
$$;

create or replace function public.is_outing_admin(p_outing_id uuid)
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
      and (gm.role in ('owner', 'admin') or o.created_by = (select auth.uid()))
  );
$$;

revoke all on function public.is_outing_member(uuid) from public, anon;
revoke all on function public.is_outing_admin(uuid) from public, anon;
grant execute on function public.is_outing_member(uuid) to authenticated;
grant execute on function public.is_outing_admin(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.checklist_category as enum (
  'essentials',
  'clothing',
  'safety',
  'food',
  'documents',
  'misc'
);

create type public.equipment_scope as enum ('shared', 'personal');
create type public.equipment_status as enum ('needed', 'assigned', 'packed');

create type public.food_category as enum (
  'breakfast',
  'lunch',
  'dinner',
  'snacks',
  'drinks',
  'supplies',
  'other'
);

create type public.task_priority as enum ('low', 'medium', 'high');
create type public.task_status as enum ('pending', 'in_progress', 'completed');

create type public.expense_category as enum (
  'transport',
  'food',
  'stay',
  'gear',
  'permits',
  'activities',
  'other'
);

create type public.expense_split_method as enum ('equal', 'custom', 'percentage');

-- ---------------------------------------------------------------------------
-- 1. Smart Preparation Checklists
-- ---------------------------------------------------------------------------
create table public.outing_checklists (
  id uuid primary key default gen_random_uuid(),
  outing_id uuid not null references public.outings(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 2 and 100),
  description text check (description is null or char_length(description) <= 300),
  source_template public.outing_activity_type,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.outing_checklist_items (
  id uuid primary key default gen_random_uuid(),
  checklist_id uuid not null references public.outing_checklists(id) on delete cascade,
  outing_id uuid not null references public.outings(id) on delete cascade,
  label text not null check (char_length(trim(label)) between 1 and 140),
  category public.checklist_category not null default 'essentials',
  is_completed boolean not null default false,
  completed_by uuid references public.profiles(id) on delete set null,
  completed_at timestamptz,
  sort_order integer not null default 0,
  client_request_id text unique check (client_request_id is null or char_length(client_request_id) <= 80),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index idx_checklist_items_unique_label
  on public.outing_checklist_items (checklist_id, lower(trim(label)));
create index idx_outing_checklists_outing
  on public.outing_checklists (outing_id, created_at desc);
create index idx_outing_checklist_items_checklist
  on public.outing_checklist_items (checklist_id, is_completed, sort_order, created_at asc);
create index idx_outing_checklist_items_outing
  on public.outing_checklist_items (outing_id, is_completed);

-- ---------------------------------------------------------------------------
-- 2. Equipment & Packing Management
-- ---------------------------------------------------------------------------
create table public.outing_equipment_items (
  id uuid primary key default gen_random_uuid(),
  outing_id uuid not null references public.outings(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  quantity integer not null default 1 check (quantity between 1 and 999),
  unit text check (unit is null or char_length(trim(unit)) <= 24),
  scope public.equipment_scope not null default 'shared',
  status public.equipment_status not null default 'needed',
  is_essential boolean not null default false,
  assigned_to uuid references public.profiles(id) on delete set null,
  notes text check (notes is null or char_length(notes) <= 300),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_outing_equipment_outing_status
  on public.outing_equipment_items (outing_id, is_essential desc, status, created_at asc);
create index idx_outing_equipment_assignee
  on public.outing_equipment_items (assigned_to) where assigned_to is not null;

-- ---------------------------------------------------------------------------
-- 3. Food & Supplies Planning
-- ---------------------------------------------------------------------------
create table public.outing_food_items (
  id uuid primary key default gen_random_uuid(),
  outing_id uuid not null references public.outings(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  category public.food_category not null default 'snacks',
  quantity_label text check (quantity_label is null or char_length(trim(quantity_label)) <= 60),
  dietary_notes text check (dietary_notes is null or char_length(dietary_notes) <= 200),
  assigned_to uuid references public.profiles(id) on delete set null,
  is_purchased boolean not null default false,
  purchased_by uuid references public.profiles(id) on delete set null,
  purchased_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index idx_outing_food_unique_item
  on public.outing_food_items (outing_id, lower(trim(name)), category);
create index idx_outing_food_outing_cat
  on public.outing_food_items (outing_id, category, is_purchased, created_at asc);

-- ---------------------------------------------------------------------------
-- 4. Task Assignments
-- ---------------------------------------------------------------------------
create table public.outing_tasks (
  id uuid primary key default gen_random_uuid(),
  outing_id uuid not null references public.outings(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 2 and 140),
  description text check (description is null or char_length(description) <= 500),
  priority public.task_priority not null default 'medium',
  status public.task_status not null default 'pending',
  due_date date,
  created_by uuid references public.profiles(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.outing_task_assignees (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.outing_tasks(id) on delete cascade,
  outing_id uuid not null references public.outings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (task_id, user_id)
);

create index idx_outing_tasks_outing_status
  on public.outing_tasks (outing_id, status, due_date asc nulls last, created_at desc);
create index idx_outing_task_assignees_user
  on public.outing_task_assignees (user_id, outing_id);
create index idx_outing_task_assignees_task
  on public.outing_task_assignees (task_id);

-- ---------------------------------------------------------------------------
-- 5. Complete Expense Management & Splitting (exact integer minor units)
-- ---------------------------------------------------------------------------
create table public.outing_expenses (
  id uuid primary key default gen_random_uuid(),
  outing_id uuid not null references public.outings(id) on delete cascade,
  description text not null check (char_length(trim(description)) between 2 and 160),
  amount_minor bigint not null check (amount_minor > 0),
  currency_code text not null default 'INR' check (currency_code ~ '^[A-Z]{3}$'),
  category public.expense_category not null default 'other',
  split_method public.expense_split_method not null default 'equal',
  expense_date date not null default current_date,
  receipt_path text check (receipt_path is null or char_length(receipt_path) <= 400),
  notes text check (notes is null or char_length(notes) <= 400),
  client_request_id text unique check (client_request_id is null or char_length(client_request_id) <= 80),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.outing_expense_payers (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.outing_expenses(id) on delete cascade,
  outing_id uuid not null references public.outings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount_minor bigint not null check (amount_minor > 0),
  created_at timestamptz not null default now(),
  unique (expense_id, user_id)
);

create table public.outing_expense_shares (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.outing_expenses(id) on delete cascade,
  outing_id uuid not null references public.outings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  share_amount_minor bigint not null check (share_amount_minor >= 0),
  percentage numeric(7, 4) check (percentage is null or (percentage >= 0 and percentage <= 100)),
  is_included boolean not null default true,
  created_at timestamptz not null default now(),
  unique (expense_id, user_id)
);

create table public.outing_settlements (
  id uuid primary key default gen_random_uuid(),
  outing_id uuid not null references public.outings(id) on delete cascade,
  from_user_id uuid not null references public.profiles(id) on delete restrict,
  to_user_id uuid not null references public.profiles(id) on delete restrict,
  amount_minor bigint not null check (amount_minor > 0),
  currency_code text not null default 'INR' check (currency_code ~ '^[A-Z]{3}$'),
  status text not null default 'settled' check (status in ('settled', 'voided')),
  notes text check (notes is null or char_length(notes) <= 240),
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 100),
  settled_by uuid references public.profiles(id) on delete set null,
  settled_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outing_settlements_distinct_users check (from_user_id <> to_user_id)
);

create index idx_outing_expenses_outing_date
  on public.outing_expenses (outing_id, expense_date desc, created_at desc);
create index idx_outing_expense_payers_expense
  on public.outing_expense_payers (expense_id);
create index idx_outing_expense_payers_user
  on public.outing_expense_payers (user_id, outing_id);
create index idx_outing_expense_shares_expense
  on public.outing_expense_shares (expense_id);
create index idx_outing_expense_shares_user
  on public.outing_expense_shares (user_id, outing_id);
create index idx_outing_settlements_outing
  on public.outing_settlements (outing_id, settled_at desc);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create trigger trg_outing_checklists_updated_at
  before update on public.outing_checklists
  for each row execute function public.set_updated_at();
create trigger trg_outing_checklist_items_updated_at
  before update on public.outing_checklist_items
  for each row execute function public.set_updated_at();
create trigger trg_outing_equipment_items_updated_at
  before update on public.outing_equipment_items
  for each row execute function public.set_updated_at();
create trigger trg_outing_food_items_updated_at
  before update on public.outing_food_items
  for each row execute function public.set_updated_at();
create trigger trg_outing_tasks_updated_at
  before update on public.outing_tasks
  for each row execute function public.set_updated_at();
create trigger trg_outing_expenses_updated_at
  before update on public.outing_expenses
  for each row execute function public.set_updated_at();
create trigger trg_outing_settlements_updated_at
  before update on public.outing_settlements
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Enable Row Level Security on every Phase 3 table
-- ---------------------------------------------------------------------------
alter table public.outing_checklists enable row level security;
alter table public.outing_checklist_items enable row level security;
alter table public.outing_equipment_items enable row level security;
alter table public.outing_food_items enable row level security;
alter table public.outing_tasks enable row level security;
alter table public.outing_task_assignees enable row level security;
alter table public.outing_expenses enable row level security;
alter table public.outing_expense_payers enable row level security;
alter table public.outing_expense_shares enable row level security;
alter table public.outing_settlements enable row level security;

-- Checklists & items
create policy "checklists_select_member" on public.outing_checklists
  for select to authenticated using (public.is_outing_member(outing_id));
create policy "checklists_insert_member" on public.outing_checklists
  for insert to authenticated
  with check (public.is_outing_member(outing_id) and created_by = (select auth.uid()));
create policy "checklists_update_creator_or_admin" on public.outing_checklists
  for update to authenticated
  using (public.is_outing_member(outing_id) and (created_by = (select auth.uid()) or public.is_outing_admin(outing_id)))
  with check (public.is_outing_member(outing_id));
create policy "checklists_delete_creator_or_admin" on public.outing_checklists
  for delete to authenticated
  using (public.is_outing_member(outing_id) and (created_by = (select auth.uid()) or public.is_outing_admin(outing_id)));

create policy "checklist_items_select_member" on public.outing_checklist_items
  for select to authenticated using (public.is_outing_member(outing_id));
create policy "checklist_items_insert_member" on public.outing_checklist_items
  for insert to authenticated
  with check (public.is_outing_member(outing_id) and created_by = (select auth.uid()));
create policy "checklist_items_update_member" on public.outing_checklist_items
  for update to authenticated
  using (public.is_outing_member(outing_id))
  with check (public.is_outing_member(outing_id));
create policy "checklist_items_delete_creator_or_admin" on public.outing_checklist_items
  for delete to authenticated
  using (public.is_outing_member(outing_id) and (created_by = (select auth.uid()) or public.is_outing_admin(outing_id)));

-- Equipment
create policy "equipment_select_member" on public.outing_equipment_items
  for select to authenticated using (public.is_outing_member(outing_id));
create policy "equipment_insert_member" on public.outing_equipment_items
  for insert to authenticated
  with check (public.is_outing_member(outing_id) and created_by = (select auth.uid()));
create policy "equipment_update_member" on public.outing_equipment_items
  for update to authenticated
  using (public.is_outing_member(outing_id))
  with check (public.is_outing_member(outing_id));
create policy "equipment_delete_creator_or_admin" on public.outing_equipment_items
  for delete to authenticated
  using (public.is_outing_member(outing_id) and (created_by = (select auth.uid()) or public.is_outing_admin(outing_id)));

-- Food
create policy "food_select_member" on public.outing_food_items
  for select to authenticated using (public.is_outing_member(outing_id));
create policy "food_insert_member" on public.outing_food_items
  for insert to authenticated
  with check (public.is_outing_member(outing_id) and created_by = (select auth.uid()));
create policy "food_update_member" on public.outing_food_items
  for update to authenticated
  using (public.is_outing_member(outing_id))
  with check (public.is_outing_member(outing_id));
create policy "food_delete_creator_or_admin" on public.outing_food_items
  for delete to authenticated
  using (public.is_outing_member(outing_id) and (created_by = (select auth.uid()) or public.is_outing_admin(outing_id)));

-- Tasks & assignees (members may update their own assigned tasks; admins/creators manage all)
create policy "tasks_select_member" on public.outing_tasks
  for select to authenticated using (public.is_outing_member(outing_id));
create policy "tasks_insert_member" on public.outing_tasks
  for insert to authenticated
  with check (public.is_outing_member(outing_id) and created_by = (select auth.uid()));
create policy "tasks_update_assignee_or_admin" on public.outing_tasks
  for update to authenticated
  using (
    public.is_outing_member(outing_id)
    and (
      created_by = (select auth.uid())
      or public.is_outing_admin(outing_id)
      or exists (
        select 1 from public.outing_task_assignees a
        where a.task_id = outing_tasks.id and a.user_id = (select auth.uid())
      )
    )
  )
  with check (public.is_outing_member(outing_id));
create policy "tasks_delete_creator_or_admin" on public.outing_tasks
  for delete to authenticated
  using (public.is_outing_member(outing_id) and (created_by = (select auth.uid()) or public.is_outing_admin(outing_id)));

create policy "task_assignees_select_member" on public.outing_task_assignees
  for select to authenticated using (public.is_outing_member(outing_id));
create policy "task_assignees_insert_creator_or_admin" on public.outing_task_assignees
  for insert to authenticated
  with check (
    public.is_outing_member(outing_id)
    and (
      public.is_outing_admin(outing_id)
      or exists (
        select 1 from public.outing_tasks t
        where t.id = outing_task_assignees.task_id and t.created_by = (select auth.uid())
      )
    )
  );
create policy "task_assignees_delete_creator_or_admin_or_self" on public.outing_task_assignees
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_outing_admin(outing_id)
    or exists (
      select 1 from public.outing_tasks t
      where t.id = outing_task_assignees.task_id and t.created_by = (select auth.uid())
    )
  );

-- Expenses, payers, shares & settlements
-- Direct inserts/updates for expenses & settlements go through atomic RPCs below so totals stay balanced!
create policy "expenses_select_member" on public.outing_expenses
  for select to authenticated using (public.is_outing_member(outing_id));
create policy "expenses_delete_creator_or_admin" on public.outing_expenses
  for delete to authenticated
  using (public.is_outing_member(outing_id) and (created_by = (select auth.uid()) or public.is_outing_admin(outing_id)));

create policy "expense_payers_select_member" on public.outing_expense_payers
  for select to authenticated using (public.is_outing_member(outing_id));
create policy "expense_shares_select_member" on public.outing_expense_shares
  for select to authenticated using (public.is_outing_member(outing_id));

create policy "settlements_select_member" on public.outing_settlements
  for select to authenticated using (public.is_outing_member(outing_id));
create policy "settlements_void_actor_or_admin" on public.outing_settlements
  for update to authenticated
  using (
    public.is_outing_member(outing_id)
    and status = 'settled'
    and (
      settled_by = (select auth.uid())
      or from_user_id = (select auth.uid())
      or to_user_id = (select auth.uid())
      or public.is_outing_admin(outing_id)
    )
  )
  with check (status = 'voided');

-- ---------------------------------------------------------------------------
-- Atomic RPC: record or replace an expense with balanced payers and shares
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
    nullif(trim(coalesce(p_receipt_path, '')), ''),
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

-- ---------------------------------------------------------------------------
-- Atomic RPC: record a settlement with idempotency protection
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

  select id into v_settlement_id
  from public.outing_settlements
  where idempotency_key = p_idempotency_key;
  if found then
    return v_settlement_id;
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

revoke all on function public.record_outing_expense(
  uuid, text, bigint, text, public.expense_category, public.expense_split_method,
  date, text, text, jsonb, jsonb, text
) from public, anon;
revoke all on function public.record_outing_settlement(
  uuid, uuid, uuid, bigint, text, text, text
) from public, anon;

grant execute on function public.record_outing_expense(
  uuid, text, bigint, text, public.expense_category, public.expense_split_method,
  date, text, text, jsonb, jsonb, text
) to authenticated;
grant execute on function public.record_outing_settlement(
  uuid, uuid, uuid, bigint, text, text, text
) to authenticated;
