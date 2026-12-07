-- Kantorek: search, and who voted for what in polls copied from Facebook
-- (docs/ops/kantorek-feed.md; Partytura → Patterns → Kantorek (feed)). Run as
-- postgres.
--
-- Poll voters: the bot reads each option's voters on Facebook once (and again
-- while the post is fresh and the number of votes changes), as with likes
-- (043). poll_voters_synced_at says when. A name linked to an account (042)
-- is shown with the account's name.
--
-- Search: posts whose text, comments, poll or author names contain every word
-- typed, ignoring case and Polish diacritics.

-- ---------------------------------------------------------------- poll voters

alter table public.feed_posts
  add column if not exists poll_voters_synced_at timestamptz,
  add column if not exists poll_voters_synced_count integer;

create table if not exists public.feed_facebook_poll_voters (
  option_id uuid not null references public.feed_poll_options(id) on delete cascade,
  fb_user_id text not null check (fb_user_id ~ '^[0-9]{1,30}$'),
  name text not null check (char_length(trim(name)) between 1 and 120),
  primary key (option_id, fb_user_id)
);

alter table public.feed_facebook_poll_voters enable row level security;
revoke all on public.feed_facebook_poll_voters from public, anon, authenticated;

-- service_role: when each post's poll voters were read.
create or replace function public.facebook_poll_state(p_external_ids text[])
returns table (external_id text, poll_voters_synced_at timestamptz, poll_voters_synced_count integer)
language sql
stable
security definer
set search_path = public
as $$
  select p.external_id, p.poll_voters_synced_at, p.poll_voters_synced_count
  from public.feed_posts p
  where p.external_id = any(p_external_ids);
$$;

-- service_role: the voters of every option of a post's poll, replacing the
-- last read. p_options: [{"label": "...", "voters": [{"id", "name"}]}];
-- p_vote_count: the total number of votes the list was read at.
create or replace function public.sync_facebook_poll_voters(p_external_id text, p_vote_count integer, p_options jsonb)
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
  if jsonb_typeof(p_options) <> 'array' then
    raise exception 'options_must_be_array' using errcode = '22023';
  end if;
  delete from public.feed_facebook_poll_voters f
  using public.feed_poll_options o
  where o.id = f.option_id and o.post_id = v_post;
  insert into public.feed_facebook_poll_voters (option_id, fb_user_id, name)
  select o.id, voter.value ->> 'id', left(trim(voter.value ->> 'name'), 120)
  from jsonb_array_elements(p_options) opt
  join public.feed_poll_options o on o.post_id = v_post and o.label = trim(opt.value ->> 'label')
  cross join lateral jsonb_array_elements(coalesce(opt.value -> 'voters', '[]'::jsonb)) voter
  where coalesce(voter.value ->> 'id', '') ~ '^[0-9]{1,30}$' and trim(coalesce(voter.value ->> 'name', '')) <> ''
    and not public.feed_facebook_excluded(voter.value ->> 'name')
  on conflict do nothing;
  update public.feed_posts
  set poll_voters_synced_at = now(), poll_voters_synced_count = greatest(coalesce(p_vote_count, 0), 0)
  where id = v_post;
  return (select count(*)::integer from public.feed_facebook_poll_voters f
          join public.feed_poll_options o on o.id = f.option_id where o.post_id = v_post);
end;
$$;

revoke all on function public.facebook_poll_state(text[]) from public, anon, authenticated;
revoke all on function public.sync_facebook_poll_voters(text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.facebook_poll_state(text[]) to service_role;
grant execute on function public.sync_facebook_poll_voters(text, integer, jsonb) to service_role;

-- As in 043, plus poll.votersListed: whether "who voted" can be shown (always
-- for polls in the app, for a Facebook poll once its voters were read).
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
        'votersListed', not pl.closed or p.poll_voters_synced_at is not null,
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

-- As in 043, plus the people who voted for an option on Facebook.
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
  where p_option_id is null and f.post_id = p_post_id and public.feed_require_uid() is not null
  union all
  select coalesce(pr.full_name, f.name)
  from public.feed_facebook_poll_voters f
  join public.feed_poll_options o on o.id = f.option_id and o.post_id = p_post_id
  left join public.profiles pr on pr.id = public.feed_facebook_account(f.name)
  where f.option_id = p_option_id and public.feed_require_uid() is not null;
$$;

revoke all on function public.feed_post_json(uuid, uuid) from public, anon, authenticated;
revoke all on function public.feed_people(uuid, uuid) from public, anon;
grant execute on function public.feed_people(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- search

-- Lowercase without Polish diacritics, for matching what was typed.
create or replace function public.feed_search_key(p_text text)
returns text
language sql
immutable
set search_path = public
as $$
  select lower(translate(coalesce(p_text, ''), 'ąćęłńóśźżĄĆĘŁŃÓŚŹŻ', 'acelnoszzACELNOSZZ'));
$$;

-- Signed-in members: posts matching every word of p_query (2+ letters), newest
-- first, at most 50, as in list_feed.
create or replace function public.search_feed(p_query text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with me as (select public.feed_require_uid() as uid),
  query as (select public.feed_search_key(left(trim(coalesce(p_query, '')), 200)) as q),
  words as (
    select distinct w from query, regexp_split_to_table(query.q, '\s+') w where w <> ''
  ),
  docs as (
    select p.id, p.created_at, public.feed_search_key(concat_ws(' ',
      p.body, pr.full_name, p.external_author_name,
      (select string_agg(concat_ws(' ', c.body, cp.full_name, c.external_author_name), ' ')
       from public.feed_comments c left join public.profiles cp on cp.id = c.author_id
       where c.post_id = p.id),
      (select pl.question from public.feed_polls pl where pl.post_id = p.id),
      (select string_agg(o.label, ' ') from public.feed_poll_options o where o.post_id = p.id)
    )) as doc
    from public.feed_posts p
    left join public.profiles pr on pr.id = p.author_id
  ),
  hits as (
    select d.id, d.created_at
    from docs d, query
    where char_length(query.q) >= 2
      and exists (select 1 from words)
      and not exists (select 1 from words where strpos(d.doc, words.w) = 0)
    order by d.created_at desc
    limit 50
  )
  select coalesce(jsonb_agg(public.feed_post_json(hits.id, me.uid) order by hits.created_at desc)
                  filter (where hits.id is not null), '[]'::jsonb)
  from me left join hits on true;
$$;

revoke all on function public.search_feed(text) from public, anon;
grant execute on function public.search_feed(text) to authenticated;
