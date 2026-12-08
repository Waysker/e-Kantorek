-- "Nie licz do bazy": an event that does not count toward one member's attendance
-- percentage (e.g. they declared, but there was no room in the line-up). The
-- event drops out of that member's denominator and any points entered for it are
-- ignored. Applies to both summary sources (original sheet and app); neither
-- sheet is changed. See docs/reference/attendance-model.md.
--
-- Every signed-in member may read; board/admin write through
-- set_attendance_exclusion. Each change is kept in change_journal.

create table if not exists public.attendance_exclusions (
  member_id text not null references public.members(member_id) on delete cascade,
  event_id text not null references public.events(event_id) on delete cascade,
  recorded_by_profile_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (member_id, event_id)
);

create index if not exists idx_attendance_exclusions_event
  on public.attendance_exclusions (event_id);

alter table public.attendance_exclusions enable row level security;

drop policy if exists "Allow authenticated read attendance exclusions" on public.attendance_exclusions;
create policy "Allow authenticated read attendance exclusions"
on public.attendance_exclusions
for select
to authenticated
using (true);

revoke all on public.attendance_exclusions from anon, authenticated;
grant select on public.attendance_exclusions to authenticated;
grant all on public.attendance_exclusions to service_role;

create or replace function public.set_attendance_exclusion(
  p_event_id text,
  p_member_id text,
  p_excluded boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid;
  caller_role text;
  v_changed integer;
begin
  caller_id := auth.uid();
  if caller_id is null then
    raise exception 'Unauthorized.';
  end if;

  select p.role into caller_role from public.profiles p where p.id = caller_id;
  if caller_role is null or caller_role not in ('board', 'admin') then
    raise exception 'Only board or admin can change attendance exclusions.';
  end if;

  if p_excluded is null then
    raise exception 'p_excluded is required.';
  end if;

  if p_excluded then
    insert into public.attendance_exclusions (member_id, event_id, recorded_by_profile_id)
    values (p_member_id, p_event_id, caller_id)
    on conflict (member_id, event_id) do nothing;
  else
    delete from public.attendance_exclusions
    where member_id = p_member_id and event_id = p_event_id;
  end if;

  get diagnostics v_changed = row_count;
  if v_changed > 0 then
    insert into public.change_journal (entity_type, entity_id, action, actor, payload)
    values (
      'attendance_exclusions',
      p_event_id,
      case when p_excluded then 'attendance_exclusion_added' else 'attendance_exclusion_removed' end,
      'profile:' || caller_id::text,
      jsonb_build_object('member_id', p_member_id)
    );
  end if;
end;
$$;

revoke all on function public.set_attendance_exclusion(text, text, boolean) from public, anon;
grant execute on function public.set_attendance_exclusion(text, text, boolean) to authenticated;
