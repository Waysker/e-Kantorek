-- Kantorek: the whole history of the Facebook group (docs/ops/kantorek-feed.md →
-- Historia grupy). Run as postgres.
--
-- - Polls copied from Facebook may have up to 100 options (the app's own polls
--   stay at 10).
-- - The history run copies old posts from the group's list; their comments,
--   likes and poll voters need the post opened, so the bot takes a few from a
--   queue on every run.

-- As in 041, with up to 100 poll options.
create or replace function public.sync_facebook_post(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_external text := trim(coalesce(p ->> 'externalId', ''));
  v_author text := left(trim(coalesce(p ->> 'authorName', '')), 120);
  v_body text := trim(coalesce(p ->> 'body', ''));
  v_url text := nullif(trim(coalesce(p ->> 'externalUrl', '')), '');
  v_likes integer := greatest(coalesce((p ->> 'likeCount')::integer, 0), 0);
  v_poll jsonb := case when jsonb_typeof(p -> 'poll') = 'object' then p -> 'poll' end;
  v_created timestamptz;
  v_post uuid;
  v_status text;
  v_option jsonb;
  v_comment jsonb;
  v_comment_id text;
  v_comment_body text;
  v_comment_author text;
  v_new_comments integer := 0;
begin
  if v_external !~ '^[0-9]{1,30}$' then
    raise exception 'external_id_required' using errcode = '22023';
  end if;
  if v_author = '' then
    raise exception 'author_required' using errcode = '22023';
  end if;
  if v_url is not null and v_url !~ '^https://' then
    raise exception 'invalid_url' using errcode = '22023';
  end if;
  begin
    v_created := (p ->> 'createdAt')::timestamptz;
  exception when others then
    v_created := null;
  end;
  if v_created is null or v_created > now() + interval '1 day' then
    raise exception 'invalid_date' using errcode = '22023';
  end if;
  if v_body = '' and v_poll is null then
    raise exception 'empty_post' using errcode = '22023';
  end if;
  if char_length(v_body) > 5000 then
    v_body := left(v_body, 4999) || '…';
  end if;

  if exists (select 1 from public.feed_facebook_tombstones where kind = 'post' and external_id = v_external)
     or public.feed_facebook_excluded(v_author) then
    return jsonb_build_object('status', 'skipped', 'id', null, 'newComments', 0);
  end if;

  select id into v_post from public.feed_posts where external_id = v_external;

  if v_post is null then
    -- Imported by hand earlier: its link carries the same id.
    select id into v_post
    from public.feed_posts
    where source = 'facebook' and external_id is null
      and external_url ~ ('[/=]' || v_external || '([/?&#]|$)')
    order by created_at
    limit 1;
    if v_post is not null then
      update public.feed_posts set external_id = v_external where id = v_post;
    end if;
  end if;

  if v_post is null then
    insert into public.feed_posts (
      author_id, body, created_at, notified_at, source, external_author_name, external_url,
      external_like_count, external_id
    ) values (
      public.feed_facebook_account(v_author), v_body, v_created,
      -- Fresh posts are announced like posts written in the app (push_new_events).
      case when v_created > now() - interval '1 day' then null else now() end,
      'facebook', v_author, v_url, v_likes, v_external
    ) returning id into v_post;
    v_status := 'created';
  else
    update public.feed_posts
    set external_like_count = v_likes,
        external_url = coalesce(external_url, v_url),
        body = case when edited_at is null and v_body <> '' then v_body else body end
    where id = v_post;
    v_status := 'updated';
  end if;

  if v_poll is not null then
    if jsonb_typeof(v_poll -> 'options') <> 'array' or jsonb_array_length(v_poll -> 'options') not between 2 and 100 then
      raise exception 'poll_needs_2_to_100_options' using errcode = '22023';
    end if;
    insert into public.feed_polls (post_id, question, multiple, closed)
    values (v_post, left(trim(v_poll ->> 'question'), 300), coalesce((v_poll ->> 'multiple')::boolean, false), true)
    on conflict (post_id) do nothing;
    for v_option in select value from jsonb_array_elements(v_poll -> 'options')
    loop
      update public.feed_poll_options
      set external_votes = greatest(coalesce((v_option ->> 'votes')::integer, 0), 0)
      where post_id = v_post and label = left(trim(v_option ->> 'label'), 200);
      if not found then
        insert into public.feed_poll_options (post_id, position, label, external_votes)
        select v_post, coalesce(max(position), 0) + 1, left(trim(v_option ->> 'label'), 200),
               greatest(coalesce((v_option ->> 'votes')::integer, 0), 0)
        from public.feed_poll_options where post_id = v_post;
      end if;
    end loop;
  end if;

  for v_comment in select value from jsonb_array_elements(coalesce(p -> 'comments', '[]'::jsonb))
  loop
    v_comment_id := trim(coalesce(v_comment ->> 'externalId', ''));
    v_comment_body := trim(coalesce(v_comment ->> 'body', ''));
    v_comment_author := left(coalesce(nullif(trim(v_comment ->> 'authorName'), ''), 'Ktoś z Facebooka'), 120);
    if v_comment_id !~ '^[0-9_]{1,60}$' or v_comment_body = ''
       or exists (select 1 from public.feed_facebook_tombstones where kind = 'comment' and external_id = v_comment_id)
       or public.feed_facebook_excluded(v_comment_author) then
      continue;
    end if;
    if char_length(v_comment_body) > 2000 then
      v_comment_body := left(v_comment_body, 1999) || '…';
    end if;
    update public.feed_comments
    set body = case when edited_at is null then v_comment_body else body end
    where external_id = v_comment_id;
    if not found then
      insert into public.feed_comments (post_id, author_id, external_author_name, body, created_at, external_id)
      values (
        v_post, public.feed_facebook_account(v_comment_author), v_comment_author, v_comment_body,
        coalesce(nullif(v_comment ->> 'createdAt', '')::timestamptz, now()), v_comment_id
      );
      v_new_comments := v_new_comments + 1;
    end if;
  end loop;

  return jsonb_build_object('status', v_status, 'id', v_post, 'newComments', v_new_comments);
end;
$$;

revoke all on function public.sync_facebook_post(jsonb) from public, anon, authenticated;
grant execute on function public.sync_facebook_post(jsonb) to service_role;

-- ---------------------------------------------------------------- queue

alter table public.feed_posts
  add column if not exists backfill_tries integer not null default 0;

-- service_role: copied posts whose likes (or poll voters) were never read,
-- newest first, those tried before last; a post is given up after 3 tries.
-- Each row is what sync_facebook_post needs, without comments.
create or replace function public.facebook_backfill_queue(p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with queue as (
    select p.*
    from public.feed_posts p
    where p.source = 'facebook' and p.external_id is not null and p.backfill_tries < 3
      and p.created_at < now() - interval '1 day'
      and (p.likes_synced_at is null
           or (p.poll_voters_synced_at is null and exists (select 1 from public.feed_polls pl where pl.post_id = p.id)))
    order by p.backfill_tries, p.created_at desc
    limit least(greatest(coalesce(p_limit, 0), 0), 100)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'externalId', q.external_id,
    'externalUrl', q.external_url,
    'authorName', q.external_author_name,
    'createdAt', q.created_at,
    'body', q.body,
    'likeCount', q.external_like_count,
    'poll', (
      select jsonb_build_object(
        'question', pl.question,
        'multiple', pl.multiple,
        'options', (select jsonb_agg(jsonb_build_object('label', o.label, 'votes', o.external_votes) order by o.position)
                    from public.feed_poll_options o where o.post_id = q.id)
      )
      from public.feed_polls pl where pl.post_id = q.id
    )
  ) order by q.backfill_tries, q.created_at desc), '[]'::jsonb)
  from queue q;
$$;

-- service_role: counted before the post is opened, so one that keeps failing
-- does not block the queue.
create or replace function public.facebook_backfill_started(p_external_id text)
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update public.feed_posts set backfill_tries = backfill_tries + 1 where external_id = p_external_id;
$$;

revoke all on function public.facebook_backfill_queue(integer) from public, anon, authenticated;
revoke all on function public.facebook_backfill_started(text) from public, anon, authenticated;
grant execute on function public.facebook_backfill_queue(integer) to service_role;
grant execute on function public.facebook_backfill_started(text) to service_role;
