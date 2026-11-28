-- Profile photos (Partytura → Avatar). A member sets or removes their own
-- photo in Ja; Kantorek shows it next to their posts and comments.
-- The file lives in the private Storage bucket "avatars" under
-- "<auth.uid()>/<random>.jpg" (bucket and policies: 040_avatars_storage.sql,
-- run as supabase_admin) and is shown through signed URLs, like feed files.
--
-- A table of its own, not a column on profiles: members may update their own
-- profiles row directly (003), so a column there could point at any path.
-- Here writes go only through the RPCs below, which accept only a path in the
-- caller's own folder.

create table if not exists public.profile_avatars (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  storage_path text not null,
  updated_at timestamptz not null default now()
);

alter table public.profile_avatars enable row level security;
revoke all on table public.profile_avatars from public, anon, authenticated;

-- The caller's own photo path, or null.
create or replace function public.get_my_avatar()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select a.storage_path from public.profile_avatars a where a.profile_id = auth.uid();
$$;

-- Sets the caller's photo; returns the previous path (the client removes
-- that file), or null.
create or replace function public.set_my_avatar(p_path text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_path is null
     or p_path !~ ('^' || v_uid::text || '/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|png|webp)$') then
    raise exception 'invalid_avatar_path' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'no_profile' using errcode = '42501';
  end if;

  select storage_path into v_old from public.profile_avatars where profile_id = v_uid;

  insert into public.profile_avatars (profile_id, storage_path, updated_at)
  values (v_uid, p_path, now())
  on conflict (profile_id) do update
    set storage_path = excluded.storage_path, updated_at = excluded.updated_at;

  return case when v_old is distinct from p_path then v_old end;
end;
$$;

-- Removes the caller's photo; returns the removed path, or null.
create or replace function public.clear_my_avatar()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  delete from public.profile_avatars where profile_id = v_uid returning storage_path into v_old;
  return v_old;
end;
$$;

revoke all on function public.get_my_avatar() from public, anon;
revoke all on function public.set_my_avatar(text) from public, anon;
revoke all on function public.clear_my_avatar() from public, anon;
grant execute on function public.get_my_avatar() to authenticated;
grant execute on function public.set_my_avatar(text) to authenticated;
grant execute on function public.clear_my_avatar() to authenticated;

-- Kantorek: as in 038, plus authorAvatarPath (null without an account or photo).

create or replace function public.feed_post_json(p_post_id uuid, p_uid uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id,
    'authorId', p.author_id,
    'authorName', coalesce(pr.full_name, p.external_author_name, 'Konto usunięte'),
    'authorAvatarPath', av.storage_path,
    'body', p.body,
    'createdAt', p.created_at,
    'editedAt', p.edited_at,
    'pinned', p.pinned_at is not null,
    'mine', coalesce(p.author_id = p_uid, false),
    'source', p.source,
    'externalUrl', p.external_url,
    'likeCount', p.external_like_count + (select count(*) from public.feed_reactions r where r.post_id = p.id),
    'likedByMe', exists (select 1 from public.feed_reactions r where r.post_id = p.id and r.profile_id = p_uid),
    'commentCount', (select count(*) from public.feed_comments c where c.post_id = p.id),
    'attachments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'path', a.storage_path, 'kind', a.kind, 'fileName', a.file_name,
        'mimeType', a.mime_type, 'sizeBytes', a.size_bytes, 'width', a.width, 'height', a.height
      ) order by a.position)
      from public.feed_attachments a where a.post_id = p.id
    ), '[]'::jsonb),
    'poll', (
      select jsonb_build_object(
        'question', pl.question,
        'multiple', pl.multiple,
        'closed', pl.closed,
        'voterCount', (select count(distinct v.profile_id) from public.feed_poll_votes v where v.post_id = p.id)
                      + case when pl.closed
                             then (select coalesce(sum(o.external_votes), 0) from public.feed_poll_options o where o.post_id = p.id)
                             else 0 end,
        'options', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', o.id,
            'label', o.label,
            'votes', o.external_votes + (select count(*) from public.feed_poll_votes v where v.option_id = o.id),
            'mine', exists (select 1 from public.feed_poll_votes v where v.option_id = o.id and v.profile_id = p_uid)
          ) order by o.position)
          from public.feed_poll_options o where o.post_id = p.id
        ), '[]'::jsonb)
      )
      from public.feed_polls pl where pl.post_id = p.id
    )
  )
  from public.feed_posts p
  left join public.profiles pr on pr.id = p.author_id
  left join public.profile_avatars av on av.profile_id = p.author_id
  where p.id = p_post_id;
$$;

create or replace function public.get_feed_post(p_post_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'post', public.feed_post_json(p_post_id, public.feed_require_uid()),
    'comments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'authorId', c.author_id,
        'authorName', coalesce(pr.full_name, c.external_author_name, 'Konto usunięte'),
        'authorAvatarPath', av.storage_path,
        'body', c.body,
        'createdAt', c.created_at,
        'editedAt', c.edited_at,
        'mine', coalesce(c.author_id = auth.uid(), false)
      ) order by c.created_at)
      from public.feed_comments c
      left join public.profiles pr on pr.id = c.author_id
      left join public.profile_avatars av on av.profile_id = c.author_id
      where c.post_id = p_post_id
    ), '[]'::jsonb)
  );
$$;
