-- "Nowości": the newest announcement (its number in app/src/news/entries.ts) a
-- member has dismissed. The announcements themselves live in the app code.

create table if not exists public.news_seen (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  seen_id integer not null default 0,
  updated_at timestamptz not null default now()
);

-- No policies: clients go through the RPCs below only.
alter table public.news_seen enable row level security;
revoke all on public.news_seen from public, anon, authenticated;
grant select, insert, update, delete on public.news_seen to service_role;

-- Everyone who has an account today has not seen anything yet: they get the
-- first announcement. Accounts created later start silent (see get_news_seen).
insert into public.news_seen (profile_id, seen_id)
select id, 0 from public.profiles
on conflict do nothing;

-- null = this account has no record yet (created after the announcements began):
-- the app marks it up to date without showing the history.
create or replace function public.get_news_seen()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select seen_id from public.news_seen where profile_id = auth.uid();
$$;

create or replace function public.mark_news_seen(p_id integer)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_profile uuid := auth.uid();
begin
  if v_profile is null or not exists (select 1 from public.profiles where id = v_profile) then
    return;
  end if;
  insert into public.news_seen (profile_id, seen_id)
  values (v_profile, greatest(p_id, 0))
  on conflict (profile_id) do update
    set seen_id = greatest(news_seen.seen_id, excluded.seen_id),
        updated_at = now();
end;
$$;

revoke all on function public.get_news_seen() from public, anon;
revoke all on function public.mark_news_seen(integer) from public, anon;
grant execute on function public.get_news_seen() to authenticated;
grant execute on function public.mark_news_seen(integer) to authenticated;
