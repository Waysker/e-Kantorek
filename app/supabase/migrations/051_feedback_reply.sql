-- The author learns that their report got an answer: a push notification and a
-- card on Start.
--
-- - reply_at: when an admin last changed the status or the answer (null while
--   there is nothing to tell, and for the admin's own reports).
-- - reply_notified_at / reply_seen_at: that change was pushed / seen.
-- Answers given before this migration are not announced.

alter table public.feedback_reports add column if not exists reply_at timestamptz;
alter table public.feedback_reports add column if not exists reply_notified_at timestamptz;
alter table public.feedback_reports add column if not exists reply_seen_at timestamptz;

create index if not exists idx_feedback_reports_reply_unnotified
  on public.feedback_reports (reply_at) where reply_at is not null and reply_notified_at is null;

create or replace function public.admin_set_feedback(p_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_note text := nullif(left(trim(coalesce(p_note, '')), 1000), '');
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then
    raise exception 'admin_only' using errcode = '42501';
  end if;
  if p_status not in ('new', 'planned', 'done', 'declined') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  -- The right-hand sides see the row as it was, so "changed" compares old to new.
  update public.feedback_reports f
  set reply_at = case
        when f.status = p_status and f.admin_note is not distinct from v_note then f.reply_at
        when f.author_id = auth.uid() or (p_status = 'new' and v_note is null) then null
        else now()
      end,
      reply_notified_at = case
        when f.status = p_status and f.admin_note is not distinct from v_note then f.reply_notified_at
      end,
      reply_seen_at = case
        when f.status = p_status and f.admin_note is not distinct from v_note then f.reply_seen_at
      end,
      status = p_status,
      admin_note = v_note,
      updated_at = now()
  where f.id = p_id;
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
    'body', f.body,
    'status', f.status,
    'note', f.admin_note,
    'createdAt', f.created_at,
    'unseenReply', f.reply_at is not null and f.reply_seen_at is null
  ) order by f.created_at desc), '[]'::jsonb)
  from public.feedback_reports f
  where f.author_id = auth.uid();
$$;

create or replace function public.mark_feedback_replies_seen()
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update public.feedback_reports
  set reply_seen_at = now()
  where author_id = auth.uid() and reply_at is not null and reply_seen_at is null;
$$;

-- push_new_events (service_role): takes the answers not announced yet and marks
-- them. Older than a day, or already seen in the app: marked without announcing.
create or replace function public.claim_feedback_replies_for_push()
returns table (id uuid, author_id uuid, status text, note text, body text, fresh boolean)
language sql
volatile
security definer
set search_path = public
as $$
  update public.feedback_reports f
  set reply_notified_at = now()
  where f.reply_at is not null and f.reply_notified_at is null
  returning f.id, f.author_id, f.status, f.admin_note, f.body,
            f.reply_seen_at is null and f.reply_at > now() - interval '1 day';
$$;

revoke all on function public.mark_feedback_replies_seen() from public, anon;
grant execute on function public.mark_feedback_replies_seen() to authenticated;
revoke all on function public.claim_feedback_replies_for_push() from public, anon, authenticated;
grant execute on function public.claim_feedback_replies_for_push() to service_role;
