-- A new account sees nothing until the board lets it in
-- (docs/ops/account-approval.md). Storage policies: 056 (runs as supabase_admin).
--
-- Two guards: the API refuses every request of an account that is not approved
-- (require_approved_request, so new functions are covered without asking), and
-- the tables every member could read now also require is_approved().

begin;

-- ---------------------------------------------------------------- columns

alter table public.profiles
  add column if not exists access_status text not null default 'pending'
    check (access_status in ('pending', 'approved', 'blocked')),
  add column if not exists access_decided_at timestamptz,
  add column if not exists access_decided_by uuid,
  add column if not exists access_announced_at timestamptz;

-- Accounts that existed before: in when the board already confirmed who they
-- are or gave them a role; the rest wait in the queue. None is announced by push.
update public.profiles p
set access_status = case
      when p.role in ('section', 'leader', 'board', 'zarzad', 'admin')
        or exists (
          select 1 from public.profile_forum_links l
          where l.profile_id = p.id and l.status = 'verified'
        )
      then 'approved'
      else 'pending'
    end,
    access_announced_at = now()
where p.access_decided_at is null and p.access_announced_at is null;

-- A client can write its own profile row, but never these columns.
create or replace function public.protect_profile_access()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.access_status := 'pending';
      new.access_decided_at := null;
      new.access_decided_by := null;
      new.access_announced_at := null;
    else
      new.access_status := old.access_status;
      new.access_decided_at := old.access_decided_at;
      new.access_decided_by := old.access_decided_by;
      new.access_announced_at := old.access_announced_at;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_protect_access on public.profiles;
create trigger trg_profiles_protect_access
before insert or update on public.profiles
for each row
execute function public.protect_profile_access();

create table if not exists public.account_access_audit (
  id bigint generated always as identity primary key,
  changed_at timestamptz not null default now(),
  changed_by uuid,
  profile_id uuid not null,
  profile_full_name text,
  old_status text,
  new_status text not null
);

alter table public.account_access_audit enable row level security;
revoke all on public.account_access_audit from public, anon, authenticated;

-- ---------------------------------------------------------------- functions

create or replace function public.is_approved()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and access_status = 'approved'
  );
$$;

-- What the app asks first. Null without a profile.
create or replace function public.my_account_access()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select access_status from public.profiles where id = auth.uid();
$$;

-- Accounts that are not in: waiting or without access.
create or replace function public.list_account_requests()
returns table (
  profile_id uuid,
  full_name text,
  instrument text,
  email text,
  created_at timestamptz,
  access_status text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  perform public.forum_require_board_or_admin('list account requests');

  return query
  select p.id, p.full_name, p.instrument::text, u.email::text, p.created_at, p.access_status
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.access_status <> 'approved' and u.email_confirmed_at is not null
  order by p.access_status desc, p.created_at, p.id;
end;
$$;

create or replace function public.board_set_account_access(p_profile_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor uuid := public.forum_require_board_or_admin('decide about accounts');
  actor_role text;
  target public.profiles%rowtype;
begin
  if not public.is_approved() then
    raise exception 'not_approved' using errcode = '42501';
  end if;
  if p_status not in ('approved', 'blocked') then
    raise exception 'Invalid status.';
  end if;
  if p_profile_id = actor then
    raise exception 'You cannot change your own access.';
  end if;

  select * into target from public.profiles p where p.id = p_profile_id for update;
  if not found then
    raise exception 'Profile not found.';
  end if;

  select p.role into actor_role from public.profiles p where p.id = actor;
  if target.role = 'admin' and actor_role <> 'admin' then
    raise exception 'Only admin can change the access of an admin.';
  end if;
  if p_status = 'approved' and not exists (
    select 1 from auth.users u where u.id = p_profile_id and u.email_confirmed_at is not null
  ) then
    raise exception 'The e-mail of this account is not confirmed.';
  end if;
  if target.access_status = p_status then
    return;
  end if;

  update public.profiles
  set access_status = p_status, access_decided_at = now(), access_decided_by = actor
  where id = p_profile_id;

  insert into public.account_access_audit (changed_by, profile_id, profile_full_name, old_status, new_status)
  values (actor, p_profile_id, target.full_name, target.access_status, p_status);
end;
$$;

-- push_new_events (service_role): waiting accounts the board has not heard of.
create or replace function public.claim_account_requests_for_push()
returns table (id uuid, full_name text, instrument text)
language sql
volatile
security definer
set search_path = public, auth
as $$
  update public.profiles p
  set access_announced_at = now()
  from auth.users u
  where u.id = p.id
    and u.email_confirmed_at is not null
    and p.access_status = 'pending'
    and p.access_announced_at is null
  returning p.id, p.full_name, p.instrument::text;
$$;

revoke all on function public.is_approved() from public, anon;
revoke all on function public.my_account_access() from public, anon;
revoke all on function public.list_account_requests() from public, anon;
revoke all on function public.board_set_account_access(uuid, text) from public, anon;
revoke all on function public.claim_account_requests_for_push() from public, anon, authenticated;
grant execute on function public.is_approved() to authenticated, service_role;
grant execute on function public.my_account_access() to authenticated;
grant execute on function public.list_account_requests() to authenticated;
grant execute on function public.board_set_account_access(uuid, text) to authenticated;
grant execute on function public.claim_account_requests_for_push() to service_role;

-- ---------------------------------------------------------------- tables

-- Every "any signed-in account may read" policy.
do $$
declare
  policy record;
begin
  for policy in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and cmd = 'SELECT' and qual = 'true' and 'authenticated' = any (roles)
  loop
    execute format(
      'alter policy %I on public.%I using ((select public.is_approved()))',
      policy.policyname, policy.tablename
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------- the API

-- PostgREST runs this before every request. An account that is not approved
-- may only read its own profile and ask about its access.
create or replace function public.require_approved_request()
returns void
language plpgsql
stable
as $$
declare
  claims json := nullif(current_setting('request.jwt.claims', true), '')::json;
  path text := coalesce(current_setting('request.path', true), '');
begin
  if claims ->> 'role' is distinct from 'authenticated' then
    return;
  end if;
  if path in ('/profiles', '/rpc/my_account_access') then
    return;
  end if;
  if not public.is_approved() then
    raise exception 'not_approved' using errcode = '42501';
  end if;
end;
$$;

grant execute on function public.require_approved_request() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'public.require_approved_request';

commit;

notify pgrst, 'reload config';
notify pgrst, 'reload schema';

-- Check: how many accounts are in and how many wait.
select access_status, count(*) from public.profiles group by 1 order by 1;
