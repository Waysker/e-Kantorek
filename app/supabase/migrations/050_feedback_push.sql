-- Push notification to admins for a new report (Zarząd → Zgłoszenia).
-- push_new_events claims reports with notified_at null (claim_feedback_for_push),
-- like it does for Kantorek posts; admins who have push on get "Nowe zgłoszenie".

alter table public.feedback_reports add column if not exists notified_at timestamptz;

-- Reports that exist now are not announced.
update public.feedback_reports set notified_at = now() where notified_at is null;

create index if not exists idx_feedback_reports_unnotified
  on public.feedback_reports (created_at) where notified_at is null;

-- push_new_events (service_role): takes the reports not announced yet and marks
-- them. Reports older than a day (e.g. after downtime) are marked without announcing.
create or replace function public.claim_feedback_for_push()
returns table (id uuid, author_id uuid, author_name text, body text, fresh boolean)
language sql
volatile
security definer
set search_path = public
as $$
  with claimed as (
    update public.feedback_reports f
    set notified_at = now()
    where f.notified_at is null
    returning f.id, f.author_id, f.body, f.created_at
  )
  select c.id, c.author_id, coalesce(pr.full_name, ''), c.body,
         c.created_at > now() - interval '1 day'
  from claimed c
  left join public.profiles pr on pr.id = c.author_id;
$$;

revoke all on function public.claim_feedback_for_push() from public, anon, authenticated;
grant execute on function public.claim_feedback_for_push() to service_role;
