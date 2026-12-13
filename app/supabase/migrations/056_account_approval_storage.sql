-- Kantorek files and profile photos only for approved accounts. After 055.
-- Run as supabase_admin (storage.objects belongs to supabase_storage_admin):
--   sudo docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < 056_account_approval_storage.sql

begin;

alter policy "Feed files: members read" on storage.objects
  using (bucket_id = 'feed' and public.is_approved());
alter policy "Feed files: upload own" on storage.objects
  with check (bucket_id = 'feed' and (storage.foldername(name))[1] = auth.uid()::text and public.is_approved());

alter policy "Avatars: members read" on storage.objects
  using (bucket_id = 'avatars' and public.is_approved());
alter policy "Avatars: upload own" on storage.objects
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text and public.is_approved());

commit;
