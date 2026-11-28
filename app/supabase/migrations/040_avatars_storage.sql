-- Profile photos: private Storage bucket "avatars" and its policies.
-- Run as supabase_admin (storage.objects belongs to supabase_storage_admin;
-- postgres may not create policies on it):
--   sudo docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < 040_avatars_storage.sql
--
-- Private, like "feed": the photos are of members and stay inside the app;
-- the app shows them through signed URLs (1 h), signed together with feed
-- files. Members read every photo and write or delete only under their own
-- uid folder. Up to 1 MB, JPEG/PNG/WebP (the app sends 256 px JPEG).

do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'storage schema missing: bucket "avatars" not created';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('avatars', 'avatars', false, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update
    set public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

  execute 'drop policy if exists "Avatars: members read" on storage.objects';
  execute $p$create policy "Avatars: members read" on storage.objects
    for select to authenticated using (bucket_id = 'avatars')$p$;
  execute 'drop policy if exists "Avatars: upload own" on storage.objects';
  execute $p$create policy "Avatars: upload own" on storage.objects
    for insert to authenticated
    with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
  execute 'drop policy if exists "Avatars: delete own" on storage.objects';
  execute $p$create policy "Avatars: delete own" on storage.objects
    for delete to authenticated
    using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
end;
$$;
