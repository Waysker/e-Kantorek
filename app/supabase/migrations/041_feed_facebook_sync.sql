-- Kantorek: automatic copy of the Facebook group "Wirtualny kantorek"
-- (docs/ops/kantorek-feed.md → Automatyczna kopia z Facebooka). A bot on orbit
-- reads the group with its own Facebook account and calls sync_facebook_post
-- (service_role only) for each post it sees: a new post is added, a known one
-- gets the current likes, poll votes and new comments.
--
-- Rules:
-- - Posts and comments are matched by their Facebook id (external_id). A post
--   imported by hand earlier is found by the id in its link and gets the id.
-- - A new post or comment is linked to an account only when exactly one
--   account (confirmed e-mail) has the same name, as the import form picks it
--   (038). Later syncs never change author_id, so the board's link or unlink stays.
-- - Text the board corrected in the app (edited_at) is not overwritten.
-- - Something deleted in the app stays deleted: the delete leaves a tombstone
--   and the sync skips it. People who do not want their posts copied go to
--   feed_facebook_excluded_authors (SQL, by the name shown on Facebook).
-- - Comments missing on Facebook are not deleted (the bot may not see them all).

alter table public.feed_posts
  add column if not exists external_id text check (external_id is null or external_id ~ '^[0-9]{1,30}$');

alter table public.feed_comments
  add column if not exists external_id text check (external_id is null or external_id ~ '^[0-9_]{1,60}$');

create unique index if not exists idx_feed_posts_external_id
  on public.feed_posts (external_id) where external_id is not null;
create unique index if not exists idx_feed_comments_external_id
  on public.feed_comments (external_id) where external_id is not null;

create table if not exists public.feed_facebook_tombstones (
  kind text not null check (kind in ('post', 'comment')),
  external_id text not null,
  deleted_at timestamptz not null default now(),
  primary key (kind, external_id)
);

create table if not exists public.feed_facebook_excluded_authors (
  name text primary key check (char_length(trim(name)) between 1 and 120),
  added_at timestamptz not null default now()
);

alter table public.feed_facebook_tombstones enable row level security;
alter table public.feed_facebook_excluded_authors enable row level security;
revoke all on public.feed_facebook_tombstones from public, anon, authenticated;
revoke all on public.feed_facebook_excluded_authors from public, anon, authenticated;

-- ---------------------------------------------------------------- tombstones

create or replace function public.feed_facebook_tombstone()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.external_id is not null then
    insert into public.feed_facebook_tombstones (kind, external_id)
    values (tg_argv[0], old.external_id)
    on conflict do nothing;
  end if;
  return old;
end;
$$;

drop trigger if exists feed_posts_facebook_tombstone on public.feed_posts;
create trigger feed_posts_facebook_tombstone
  after delete on public.feed_posts
  for each row execute function public.feed_facebook_tombstone('post');

drop trigger if exists feed_comments_facebook_tombstone on public.feed_comments;
create trigger feed_comments_facebook_tombstone
  after delete on public.feed_comments
  for each row execute function public.feed_facebook_tombstone('comment');

revoke all on function public.feed_facebook_tombstone() from public, anon, authenticated;

-- ---------------------------------------------------------------- sync

-- Same comparison as the import form (AccountPicker normalizeName): case,
-- diacritics, punctuation and extra spaces do not matter.
create or replace function public.feed_facebook_name_key(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select trim(regexp_replace(regexp_replace(
    lower(translate(coalesce(p_name, ''),
      'ĄĆĘŁŃÓŚŹŻąćęłńóśźżÁÉÍÚÜÖÄáéíúüöäČŠŽčšžŘřĚěŇňŤťĎď',
      'ACELNOSZZacelnoszzAEIUUOAaeiuuoaCSZcszRrEeNnTtDd')),
    '[^a-z\s-]', ' ', 'g'), '\s+', ' ', 'g'));
$$;

-- The account with exactly this name (confirmed e-mail), or null when there is
-- none or more than one. Used once, when the sync adds a post or comment: the
-- board can relink or unlink it later (set_feed_author) and the sync keeps that.
create or replace function public.feed_facebook_account(p_name text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case when count(*) = 1 then (array_agg(p.id))[1] end
  from public.profiles p
  join auth.users u on u.id = p.id
  where u.email_confirmed_at is not null
    and public.feed_facebook_name_key(p.full_name) <> ''
    and public.feed_facebook_name_key(p.full_name) = public.feed_facebook_name_key(p_name);
$$;

create or replace function public.feed_facebook_excluded(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.feed_facebook_excluded_authors e
    where public.feed_facebook_name_key(e.name) = public.feed_facebook_name_key(p_name)
  );
$$;

-- Input (the bot's JSON):
--   {"externalId": "123", "externalUrl": "https://www.facebook.com/groups/…/posts/123/",
--    "authorName": "…", "createdAt": "2026-12-07T18:40:00+01:00", "body": "…",
--    "likeCount": 4,
--    "poll": null | {"question", "multiple", "options": [{"label", "votes"}]},
--    "comments": [{"externalId": "456", "authorName", "body", "createdAt"}]}
-- Returns {"status": "created" | "updated" | "skipped", "id", "newComments"}.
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
    if jsonb_typeof(v_poll -> 'options') <> 'array' or jsonb_array_length(v_poll -> 'options') not between 2 and 10 then
      raise exception 'poll_needs_2_to_10_options' using errcode = '22023';
    end if;
    insert into public.feed_polls (post_id, question, multiple, closed)
    values (v_post, left(trim(v_poll ->> 'question'), 300), coalesce((v_poll ->> 'multiple')::boolean, false), true)
    on conflict (post_id) do nothing;
    for v_option in select value from jsonb_array_elements(v_poll -> 'options')
    loop
      update public.feed_poll_options
      set external_votes = greatest(coalesce((v_option ->> 'votes')::integer, 0), 0)
      where post_id = v_post and label = trim(v_option ->> 'label');
      if not found then
        insert into public.feed_poll_options (post_id, position, label, external_votes)
        select v_post, coalesce(max(position), 0) + 1, trim(v_option ->> 'label'),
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

revoke all on function public.feed_facebook_name_key(text) from public, anon, authenticated;
revoke all on function public.feed_facebook_excluded(text) from public, anon, authenticated;
revoke all on function public.feed_facebook_account(text) from public, anon, authenticated;
revoke all on function public.sync_facebook_post(jsonb) from public, anon, authenticated;
grant execute on function public.sync_facebook_post(jsonb) to service_role;

-- ---------------------------------------------------------------- push

-- Posts copied from Facebook have no account: announce them with the FB name.
create or replace function public.claim_feed_posts_for_push()
returns table (id uuid, author_id uuid, author_name text, body text, has_poll boolean, attachment_count integer, fresh boolean)
language sql
volatile
security definer
set search_path = public
as $$
  with claimed as (
    update public.feed_posts p
    set notified_at = now()
    where p.notified_at is null
    returning p.id, p.author_id, p.body, p.created_at, p.external_author_name
  )
  select c.id, c.author_id, coalesce(pr.full_name, c.external_author_name, ''), c.body,
         exists (select 1 from public.feed_polls pl where pl.post_id = c.id),
         (select count(*)::integer from public.feed_attachments a where a.post_id = c.id),
         c.created_at > now() - interval '1 day'
  from claimed c
  left join public.profiles pr on pr.id = c.author_id;
$$;

revoke all on function public.claim_feed_posts_for_push() from public, anon, authenticated;
grant execute on function public.claim_feed_posts_for_push() to service_role;
