-- Kantorek: the board approves a Facebook name once (docs/ops/kantorek-feed.md →
-- Automatyczna kopia z Facebooka). "Połącz z kontem" on a post copied from
-- Facebook remembers "<name on Facebook> = <account>": all posts and comments
-- with that name, now and from later syncs, go to that account. Needed where
-- the names differ ("Ania Raczkowska" on Facebook, "Anna Raczkowska" in the app).
-- "Odłącz od konta" forgets it and unlinks everything it linked.

create table if not exists public.feed_facebook_name_links (
  name_key text primary key check (name_key <> ''),
  facebook_name text not null check (char_length(facebook_name) between 1 and 120),
  profile_id uuid not null references auth.users(id) on delete cascade,
  linked_by uuid,
  linked_at timestamptz not null default now()
);

alter table public.feed_facebook_name_links enable row level security;
revoke all on public.feed_facebook_name_links from public, anon, authenticated;

-- An approved name first; otherwise the one account with exactly this name.
create or replace function public.feed_facebook_account(p_name text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select l.profile_id from public.feed_facebook_name_links l
     where l.name_key = public.feed_facebook_name_key(p_name)),
    (select case when count(*) = 1 then (array_agg(p.id))[1] end
     from public.profiles p
     join auth.users u on u.id = p.id
     where u.email_confirmed_at is not null
       and public.feed_facebook_name_key(p.full_name) <> ''
       and public.feed_facebook_name_key(p.full_name) = public.feed_facebook_name_key(p_name))
  );
$$;

revoke all on function public.feed_facebook_account(text) from public, anon, authenticated;

-- Board/admin: link an imported post to an account, or unlink it (null).
-- With a Facebook name the choice holds for that name everywhere (see above).
create or replace function public.set_feed_author(p_post_id uuid, p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.feed_require_uid();
  v_profile uuid;
  v_name text;
  v_key text;
  v_old uuid;
begin
  if not public.feed_is_moderator(v_uid) then
    raise exception 'only_board' using errcode = '42501';
  end if;
  v_profile := public.feed_member_id(p_profile_id::text);

  select external_author_name, author_id into v_name, v_old
  from public.feed_posts
  where id = p_post_id and source = 'facebook';
  if not found then
    raise exception 'not_an_import' using errcode = '22023';
  end if;

  update public.feed_posts set author_id = v_profile where id = p_post_id;

  v_key := public.feed_facebook_name_key(v_name);
  if v_key = '' then
    return;
  end if;

  if v_profile is not null then
    insert into public.feed_facebook_name_links (name_key, facebook_name, profile_id, linked_by)
    values (v_key, v_name, v_profile, v_uid)
    on conflict (name_key) do update
      set facebook_name = excluded.facebook_name, profile_id = excluded.profile_id,
          linked_by = excluded.linked_by, linked_at = now();
    update public.feed_posts set author_id = v_profile
    where source = 'facebook' and author_id is null and public.feed_facebook_name_key(external_author_name) = v_key;
    update public.feed_comments set author_id = v_profile
    where author_id is null and external_author_name is not null
      and public.feed_facebook_name_key(external_author_name) = v_key;
  else
    delete from public.feed_facebook_name_links where name_key = v_key;
    if v_old is not null then
      update public.feed_posts set author_id = null
      where source = 'facebook' and author_id = v_old and public.feed_facebook_name_key(external_author_name) = v_key;
      update public.feed_comments set author_id = null
      where author_id = v_old and external_author_name is not null
        and public.feed_facebook_name_key(external_author_name) = v_key;
    end if;
  end if;
end;
$$;

revoke all on function public.set_feed_author(uuid, uuid) from public, anon;
grant execute on function public.set_feed_author(uuid, uuid) to authenticated;

-- Links the board already made by hand count as approvals: remember them (only
-- names that point to one account) and link the rest of that name's posts and
-- comments.
insert into public.feed_facebook_name_links (name_key, facebook_name, profile_id, linked_by)
select key, min(external_author_name), (array_agg(distinct author_id))[1], null
from (
  select public.feed_facebook_name_key(external_author_name) as key, external_author_name, author_id
  from public.feed_posts
  where source = 'facebook' and author_id is not null and external_author_name is not null
) linked
where key <> ''
group by key
having count(distinct author_id) = 1
on conflict (name_key) do nothing;

update public.feed_posts p set author_id = l.profile_id
from public.feed_facebook_name_links l
where p.source = 'facebook' and p.author_id is null
  and public.feed_facebook_name_key(p.external_author_name) = l.name_key;

update public.feed_comments c set author_id = l.profile_id
from public.feed_facebook_name_links l
where c.author_id is null and c.external_author_name is not null
  and public.feed_facebook_name_key(c.external_author_name) = l.name_key;
