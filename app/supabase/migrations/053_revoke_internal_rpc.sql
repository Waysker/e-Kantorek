-- Internal functions must not be callable with the public app key
-- (docs/ops/account-approval.md, step 0). Migrations 019 and 023 revoked from
-- PUBLIC only, but Supabase's default privileges also grant EXECUTE to anon and
-- authenticated by name, so those grants stayed.

begin;

-- Scheduler and write-queue helpers: they do not check the caller, so only the
-- server (service_role, postgres) may run them.
revoke execute on function
  public.schedule_sheet_to_supabase_sync(text, text, text, text),
  public.unschedule_sheet_to_supabase_sync(text),
  public.schedule_attendance_write_sheet_first_worker(text, text, text, text),
  public.unschedule_attendance_write_sheet_first_worker(text),
  public.claim_attendance_change_queue_items(integer),
  public.enqueue_attendance_change_batch(text, uuid, text, text, text, text, text, jsonb)
from public, anon, authenticated;

grant execute on function
  public.schedule_sheet_to_supabase_sync(text, text, text, text),
  public.unschedule_sheet_to_supabase_sync(text),
  public.schedule_attendance_write_sheet_first_worker(text, text, text, text),
  public.unschedule_attendance_write_sheet_first_worker(text),
  public.claim_attendance_change_queue_items(integer),
  public.enqueue_attendance_change_batch(text, uuid, text, text, text, text, text, jsonb)
to service_role;

-- These check the caller's role themselves and the app calls them signed in;
-- only the access without a session goes away.
revoke execute on function
  public.admin_set_profile_role(uuid, text),
  public.send_event_attendance_reminders(text, text, text[]),
  public.send_event_attendance_reminders_detailed(text, text, text[])
from public, anon;

grant execute on function
  public.admin_set_profile_role(uuid, text),
  public.send_event_attendance_reminders(text, text, text[]),
  public.send_event_attendance_reminders_detailed(text, text, text[])
to authenticated;

commit;

-- Check: must return no rows.
select p.proname as still_open_to_anon
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.prosecdef
  and p.prorettype <> 'trigger'::regtype
  and has_function_privilege('anon', p.oid, 'execute');
