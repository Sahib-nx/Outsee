-- Outsee Phase 5 Audit Remediation
-- Migration: 20261224000006_phase5_audit_remediation.sql
-- Dependencies: 20261224000005_phase5_ai_companion.sql
-- Fixes:
--   1. Critical RLS fix: enforce conversation ownership on ai_messages (SELECT/INSERT/DELETE)
--      and ai_action_proposals so member B cannot insert/read messages in member A's conversation.
--   2. Update default AI models to required defaults:
--      Gemini:   gemini-3.5-flash-lite
--      Nemotron: nvidia/nemotron-3.5-lightning-30b-a3b

-- ---------------------------------------------------------------------------
-- 1. Enforce conversation ownership on ai_messages RLS policies
-- ---------------------------------------------------------------------------
drop policy if exists "ai_messages_insert_own" on public.ai_messages;
create policy "ai_messages_insert_own" on public.ai_messages
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.ai_conversations c
      where c.id = ai_messages.conversation_id
        and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "ai_messages_select_own" on public.ai_messages;
create policy "ai_messages_select_own" on public.ai_messages
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.ai_conversations c
      where c.id = ai_messages.conversation_id
        and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "ai_messages_delete_own" on public.ai_messages;
create policy "ai_messages_delete_own" on public.ai_messages
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.ai_conversations c
      where c.id = ai_messages.conversation_id
        and c.user_id = (select auth.uid())
    )
  );

-- Defense-in-depth: ensure action proposals cannot link to another user's AI conversation
drop policy if exists "ai_proposals_insert_own" on public.ai_action_proposals;
create policy "ai_proposals_insert_own" on public.ai_action_proposals
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      ai_conversation_id is null
      or exists (
        select 1
        from public.ai_conversations c
        where c.id = ai_action_proposals.ai_conversation_id
          and c.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "ai_proposals_update_own" on public.ai_action_proposals;
create policy "ai_proposals_update_own" on public.ai_action_proposals
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (
      ai_conversation_id is null
      or exists (
        select 1
        from public.ai_conversations c
        where c.id = ai_action_proposals.ai_conversation_id
          and c.user_id = (select auth.uid())
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 2. Update default models on user_ai_preferences
-- ---------------------------------------------------------------------------
alter table public.user_ai_preferences
  alter column gemini_model set default 'gemini-3.5-flash-lite',
  alter column nemotron_model set default 'nvidia/nemotron-3.5-lightning-30b-a3b';

update public.user_ai_preferences
set gemini_model = 'gemini-3.5-flash-lite'
where gemini_model = 'gemini-3.8-flash';

update public.user_ai_preferences
set nemotron_model = 'nvidia/nemotron-3.5-lightning-30b-a3b'
where nemotron_model = 'nvidia/nemotron-3-nano-30b-a3b';
