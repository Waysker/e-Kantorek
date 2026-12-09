-- Ja → "Zgłoś błąd lub pomysł" (Zarząd → Zgłoszenia for admins).
--
-- - feedback_reports: a member's bug report or idea. The member sees their own
--   reports and the status the admin gave them; admins see all of them and set
--   status and an answer.

create table if not exists public.feedback_reports (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('bug', 'idea')),
  body text not null check (char_length(trim(body)) between 5 and 2000),
  -- Where in the app the member was (route name), and the device, for bugs.
  context text check (char_length(context) <= 200),
  user_agent text check (char_length(user_agent) <= 300),
  status text not null default 'new' check (status in ('new', 'planned', 'done', 'declined')),
  admin_note text check (char_length(admin_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_feedback_reports_author on public.feedback_reports (author_id, created_at desc);
create index if not exists idx_feedback_reports_status on public.feedback_reports (status, created_at desc);

-- No policies: clients go through the RPCs below only.
alter table public.feedback_reports enable row level security;
revoke all on public.feedback_reports from public, anon, authenticated;
grant select, insert, update, delete on public.feedback_reports to service_role;

create or replace function public.submit_feedback(p_kind text, p_body text, p_context text default null, p_user_agent text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_profile uuid := auth.uid();
  v_id uuid;
begin
  if v_profile is null or not exists (select 1 from public.profiles where id = v_profile) then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_kind not in ('bug', 'idea') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_body, ''))) < 5 then
    raise exception 'body_too_short' using errcode = '22023';
  end if;
  if (select count(*) from public.feedback_reports
      where author_id = v_profile and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'too_many' using errcode = '54000';
  end if;

  insert into public.feedback_reports (author_id, kind, body, context, user_agent)
  values (v_profile, p_kind, left(trim(p_body), 2000), left(p_context, 200), left(p_user_agent, 300))
  returning id into v_id;
  return v_id;
end;
$$;

-- The caller's own reports, newest first.
create or replace function public.my_feedback()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', f.id,
    'kind', f.kind,
    'body', f.body,
    'status', f.status,
    'note', f.admin_note,
    'createdAt', f.created_at
  ) order by f.created_at desc), '[]'::jsonb)
  from public.feedback_reports f
  where f.author_id = auth.uid();
$$;

-- Admins: all reports, open ones first, then newest.
create or replace function public.admin_feedback_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then
    raise exception 'admin_only' using errcode = '42501';
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id,
      'kind', f.kind,
      'body', f.body,
      'status', f.status,
      'note', f.admin_note,
      'context', f.context,
      'userAgent', f.user_agent,
      'author', p.full_name,
      'createdAt', f.created_at
    ) order by (f.status = 'new') desc, f.created_at desc), '[]'::jsonb)
    from (select * from public.feedback_reports order by created_at desc limit 200) f
    join public.profiles p on p.id = f.author_id
  );
end;
$$;

create or replace function public.admin_set_feedback(p_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then
    raise exception 'admin_only' using errcode = '42501';
  end if;
  if p_status not in ('new', 'planned', 'done', 'declined') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  update public.feedback_reports
  set status = p_status,
      admin_note = nullif(left(trim(coalesce(p_note, '')), 1000), ''),
      updated_at = now()
  where id = p_id;
end;
$$;

revoke all on function public.submit_feedback(text, text, text, text) from public, anon;
revoke all on function public.my_feedback() from public, anon;
revoke all on function public.admin_feedback_list() from public, anon;
revoke all on function public.admin_set_feedback(uuid, text, text) from public, anon;
grant execute on function public.submit_feedback(text, text, text, text) to authenticated;
grant execute on function public.my_feedback() to authenticated;
grant execute on function public.admin_feedback_list() to authenticated;
grant execute on function public.admin_set_feedback(uuid, text, text) to authenticated;
