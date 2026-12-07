-- Kantorek: who liked a post on Facebook, Facebook photos as avatars, and the
-- end of the manual import (docs/ops/kantorek-feed.md → Automatyczna kopia z
-- Facebooka). Run as postgres.
--
-- Likes: the bot reads who reacted to a post once (and again while the post is
-- fresh and its count changes) and stores the names. A name that belongs to an
-- account (042: approved name, or the one account with that name) counts as
-- that member's like: shown in "who liked" with the account name, and the
-- member's own like in the app is not counted twice. likes_synced_at says when
-- the list was read.
--
-- Avatars: a member linked to Facebook who has no photo in the app gets the
-- Facebook profile photo, once. A photo the member sets (or removes) later is
-- never replaced: feed_facebook_avatar_done remembers who was handled.

-- ---------------------------------------------------------------- manual import

drop function if exists public.import_feed_post(jsonb);

-- ---------------------------------------------------------------- likes

alter table public.feed_posts
  add column if not exists likes_synced_at timestamptz,
  add column if not exists likes_synced_count integer;

create table if not exists public.feed_facebook_reactions (
  post_id uuid not null references public.feed_posts(id) on delete cascade,
  fb_user_id text not null check (fb_user_id ~ '^[0-9]{1,30}$'),
  name text not null check (char_length(trim(name)) between 1 and 120),
  primary key (post_id, fb_user_id)
);

alter table public.feed_facebook_reactions enable row level security;
revoke all on public.feed_facebook_reactions from public, anon, authenticated;

-- Members whose like on Facebook counts for this post.
create or replace function public.feed_facebook_likers(p_post_id uuid)
returns table (profile_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select distinct public.feed_facebook_account(r.name)
  from public.feed_facebook_reactions r
  where r.post_id = p_post_id and public.feed_facebook_account(r.name) is not null;
$$;

revoke all on function public.feed_facebook_likers(uuid) from public, anon, authenticated;

-- service_role: when each post's likes were read (the bot decides what to read).
create or replace function public.facebook_likes_state(p_external_ids text[])
returns table (external_id text, likes_synced_at timestamptz, likes_synced_count integer)
language sql
stable
security definer
set search_path = public
as $$
  select p.external_id, p.likes_synced_at, p.likes_synced_count
  from public.feed_posts p
  where p.external_id = any(p_external_ids);
$$;

-- service_role: the full list of who reacted to a post, replacing the last one.
-- p_reactors: [{"id": "<facebook user id>", "name": "..."}]
create or replace function public.sync_facebook_reactions(p_external_id text, p_like_count integer, p_reactors jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post uuid;
begin
  select id into v_post from public.feed_posts where external_id = p_external_id;
  if v_post is null then
    raise exception 'unknown_post' using errcode = '22023';
  end if;
  if jsonb_typeof(p_reactors) <> 'array' then
    raise exception 'reactors_must_be_array' using errcode = '22023';
  end if;
  delete from public.feed_facebook_reactions where post_id = v_post;
  insert into public.feed_facebook_reactions (post_id, fb_user_id, name)
  select v_post, value ->> 'id', left(trim(value ->> 'name'), 120)
  from jsonb_array_elements(p_reactors)
  where coalesce(value ->> 'id', '') ~ '^[0-9]{1,30}$' and trim(coalesce(value ->> 'name', '')) <> ''
    and not public.feed_facebook_excluded(value ->> 'name')
  on conflict do nothing;
  update public.feed_posts
  set likes_synced_at = now(), likes_synced_count = greatest(coalesce(p_like_count, 0), 0)
  where id = v_post;
  return (select count(*)::integer from public.feed_facebook_reactions where post_id = v_post);
end;
$$;

revoke all on function public.facebook_likes_state(text[]) from public, anon, authenticated;
revoke all on function public.sync_facebook_reactions(text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.facebook_likes_state(text[]) to service_role;
grant execute on function public.sync_facebook_reactions(text, integer, jsonb) to service_role;

-- As in 039, but a member who liked on Facebook and in the app counts once.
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
    'likeCount', p.external_like_count + (
      select count(*) from public.feed_reactions r
      where r.post_id = p.id
        and not exists (select 1 from public.feed_facebook_likers(p.id) l where l.profile_id = r.profile_id)
    ),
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

-- As in 035, plus the people who liked on Facebook (account name when linked).
create or replace function public.feed_people(p_post_id uuid, p_option_id uuid default null)
returns table (full_name text)
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(pr.full_name, 'Konto usunięte')
  from (
    select r.profile_id from public.feed_reactions r
    where p_option_id is null and r.post_id = p_post_id and public.feed_require_uid() is not null
      and not exists (select 1 from public.feed_facebook_likers(p_post_id) l where l.profile_id = r.profile_id)
    union all
    select v.profile_id from public.feed_poll_votes v
    where p_option_id is not null and v.option_id = p_option_id and public.feed_require_uid() is not null
  ) people
  left join public.profiles pr on pr.id = people.profile_id
  union all
  select coalesce(pr.full_name, f.name)
  from public.feed_facebook_reactions f
  left join public.profiles pr on pr.id = public.feed_facebook_account(f.name)
  where p_option_id is null and f.post_id = p_post_id and public.feed_require_uid() is not null;
$$;

revoke all on function public.feed_post_json(uuid, uuid) from public, anon, authenticated;
revoke all on function public.feed_people(uuid, uuid) from public, anon;
grant execute on function public.feed_people(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- avatars

create table if not exists public.feed_facebook_avatar_done (
  profile_id uuid primary key references auth.users(id) on delete cascade,
  applied boolean not null,
  done_at timestamptz not null default now()
);

alter table public.feed_facebook_avatar_done enable row level security;
revoke all on public.feed_facebook_avatar_done from public, anon, authenticated;

-- service_role: of these Facebook people, the ones linked to an account that
-- has no photo and was never handled. p_people: [{"id", "name"}]
create or replace function public.facebook_avatar_candidates(p_people jsonb)
returns table (fb_user_id text, profile_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select distinct on (account) fb, account
  from (
    select value ->> 'id' as fb, public.feed_facebook_account(value ->> 'name') as account
    from jsonb_array_elements(coalesce(p_people, '[]'::jsonb))
    where coalesce(value ->> 'id', '') ~ '^[0-9]{1,30}$'
  ) people
  where account is not null
    and not exists (select 1 from public.profile_avatars a where a.profile_id = account)
    and not exists (select 1 from public.feed_facebook_avatar_done d where d.profile_id = account);
$$;

-- service_role: sets the photo uploaded to avatars/<uid>/facebook-<n>.jpg
-- unless the member has one; null path = nothing to copy (e.g. no photo on
-- Facebook). Either way the member is not handled again.
create or replace function public.apply_facebook_avatar(p_profile_id uuid, p_path text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_applied boolean := false;
begin
  if p_path is not null then
    if p_path !~ ('^' || p_profile_id::text || '/facebook-[0-9]{1,20}\.jpg$') then
      raise exception 'invalid_avatar_path' using errcode = '22023';
    end if;
    insert into public.profile_avatars (profile_id, storage_path, updated_at)
    values (p_profile_id, p_path, now())
    on conflict (profile_id) do nothing;
    v_applied := found;
  end if;
  insert into public.feed_facebook_avatar_done (profile_id, applied)
  values (p_profile_id, v_applied)
  on conflict (profile_id) do nothing;
  return v_applied;
end;
$$;

revoke all on function public.facebook_avatar_candidates(jsonb) from public, anon, authenticated;
revoke all on function public.apply_facebook_avatar(uuid, text) from public, anon, authenticated;
grant execute on function public.facebook_avatar_candidates(jsonb) to service_role;
grant execute on function public.apply_facebook_avatar(uuid, text) to service_role;
