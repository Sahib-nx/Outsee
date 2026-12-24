-- Outsee Phase 4: Private Chat Media & Voice Messages Storage Bucket
-- Migration: 20261224000004_storage_chat_media.sql
-- Dependencies: 20261224000003_phase4_social_and_realtime.sql, Supabase storage schema

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-media',
  'chat-media',
  false, -- Strictly private: served to authorized conversation members via short-lived signed URLs
  15728640, -- 15 MB max
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/webm',
    'audio/webm',
    'audio/ogg',
    'audio/mp4',
    'audio/mpeg',
    'audio/wav',
    'application/pdf',
    'text/plain',
    'text/csv'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Folder convention: chat-media/<conversation_id>/<filename>
create policy "chat_media_member_read"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'chat-media'
    and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    and public.is_conversation_member(((storage.foldername(name))[1])::uuid)
  );

create policy "chat_media_member_insert"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'chat-media'
    and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    and public.is_conversation_member(((storage.foldername(name))[1])::uuid)
  );

create policy "chat_media_owner_delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'chat-media'
    and owner_id = (select auth.uid())::text
  );
