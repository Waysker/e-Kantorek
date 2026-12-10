-- Push about a change in an event (Partytura → Patterns → Notifications):
-- push_new_events keeps what each upcoming forum event said (title, place,
-- description of the first post) and announces an edit once.
alter table public.push_forum_events_seen
  add column if not exists content jsonb,
  -- what the app compares with to mark the edit (content before the first edit
  -- of the last 3 days)
  add column if not exists previous_content jsonb,
  add column if not exists changed_notified_at timestamptz;

-- p_events: [{"id", "title", "venue", "description"}]. Stores the new content
-- and returns the previous one for every event whose content differs. The first
-- sight of an event only stores it. Rows are locked, so overlapping runs cannot
-- announce the same edit twice.
create or replace function public.claim_event_changes(p_events jsonb)
returns table (event_id text, previous jsonb)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event jsonb;
  v_content jsonb;
  v_old jsonb;
begin
  for v_event in select * from jsonb_array_elements(p_events)
  loop
    v_content := jsonb_build_object(
      'title', v_event ->> 'title',
      'venue', v_event ->> 'venue',
      'description', v_event ->> 'description'
    );
    select seen.content into v_old
    from public.push_forum_events_seen seen
    where seen.event_id = v_event ->> 'id'
    for update;
    if not found or v_old is not distinct from v_content then
      continue;
    end if;
    update public.push_forum_events_seen seen
    set content = v_content,
        previous_content = case
          when v_old is null then null
          when seen.changed_notified_at > now() - interval '3 days' then coalesce(seen.previous_content, v_old)
          else v_old
        end,
        changed_notified_at = case when v_old is null then seen.changed_notified_at else now() end
    where seen.event_id = v_event ->> 'id';
    if v_old is not null then
      event_id := v_event ->> 'id';
      previous := v_old;
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.claim_event_changes(jsonb) from public, anon, authenticated;
grant execute on function public.claim_event_changes(jsonb) to service_role;

-- The edits of the last 3 days, for the "Zmienione" tag and the highlighted
-- lines in the app.
create or replace function public.recent_event_changes()
returns table (event_id text, previous_description text)
language sql
stable
security definer
set search_path = public
as $$
  select seen.event_id, seen.previous_content ->> 'description'
  from public.push_forum_events_seen seen
  where seen.changed_notified_at > now() - interval '3 days';
$$;

revoke all on function public.recent_event_changes() from public, anon;
grant execute on function public.recent_event_changes() to authenticated;
