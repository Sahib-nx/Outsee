-- Additive, non-destructive performance indexes for Outsee hot query paths.
-- Status: AUTHORED LOCALLY (not yet applied to Mumbai Supabase — run via Supabase SQL editor/CLI).
--
-- Reversible rollback commands (run only if reverting):
--   drop index if exists public.idx_outing_expense_payers_outing;
--   drop index if exists public.idx_outing_expense_shares_outing;
--   drop index if exists public.idx_outing_task_assignees_outing;
--   drop index if exists public.idx_notifications_user_created;
--   drop index if exists public.idx_outing_checklist_items_outing_sort;
--   drop index if exists public.idx_group_invitations_group_created;

-- 1. Expense payers & shares are filtered directly by outing_id in getOutingExpensesInternal()
create index if not exists idx_outing_expense_payers_outing
  on public.outing_expense_payers (outing_id);

create index if not exists idx_outing_expense_shares_outing
  on public.outing_expense_shares (outing_id);

-- 2. Task assignees are filtered directly by outing_id in getOutingTasks()
create index if not exists idx_outing_task_assignees_outing
  on public.outing_task_assignees (outing_id);

-- 3. Notifications feed (/notifications) sorts all rows by (user_id, created_at desc)
--    Existing partial index idx_notifications_user_unread_created only covers unread rows.
create index if not exists idx_notifications_user_created
  on public.notifications (user_id, created_at desc);

-- 4. Checklist items query orders by (sort_order asc, created_at asc) within an outing
create index if not exists idx_outing_checklist_items_outing_sort
  on public.outing_checklist_items (outing_id, sort_order asc, created_at asc);

-- 5. Group admin invitation history queries by group_id ordered by created_at desc
create index if not exists idx_group_invitations_group_created
  on public.group_invitations (group_id, created_at desc);
