-- Outsee Phase 3: Private Expense Receipts Storage Bucket & Policies
-- Migration: 20261224000002_storage_receipts.sql
-- Dependencies: 20261224000001_phase3_planning_and_expenses.sql, Supabase storage schema

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'receipts',
  'receipts',
  false, -- Private bucket: authorized outing members view via signed URLs only
  5242880, -- 5 MB max
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Folder convention: receipts/<outing_id>/<filename>
create policy "receipts_member_read"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'receipts'
    and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    and public.is_outing_member(((storage.foldername(name))[1])::uuid)
  );

create policy "receipts_member_insert"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'receipts'
    and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    and public.is_outing_member(((storage.foldername(name))[1])::uuid)
  );

create policy "receipts_admin_delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'receipts'
    and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    and public.is_outing_admin(((storage.foldername(name))[1])::uuid)
  );
