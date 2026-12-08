-- Who got a push notification, who opened it, and who looked at posts and
-- events (Partytura → Patterns → Zarząd → Powiadomienia). Read by admins only;
-- members are told in Ja → Powiadomienia.
--
-- - push_sends: written by the Edge Function push_new_events, one row per
--   person and notified post or event (summary notifications carry no id, so
--   they are not recorded).
-- - activity_views: written by the app through record_activity. For each person
--   and post or event, the first time it was on screen in the feed (seen_at),
--   opened (opened_at) and opened from a notification (push_opened_at).

create table if not exists public.push_sends (
  kind text not null check (kind in ('post', 'event')),
  ref_id text not null check (char_length(ref_id) between 1 and 100),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (kind, ref_id, profile_id)
);

create table if not exists public.activity_views (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('post', 'event')),
  ref_id text not null check (char_length(ref_id) between 1 and 100),
  seen_at timestamptz not null default now(),
  opened_at timestamptz,
  push_opened_at timestamptz,
  primary key (profile_id, kind, ref_id)
);

create index if not exists idx_activity_views_ref on public.activity_views (kind, ref_id);

-- No policies: clients write through record_activity and read through
-- admin_push_overview only.
alter table public.push_sends enable row level security;
alter table public.activity_views enable row level security;
revoke all on public.push_sends from public, anon, authenticated;
revoke all on public.activity_views from public, anon, authenticated;
grant select, insert, update, delete on public.push_sends to service_role;
grant select, insert, update, delete on public.activity_views to service_role;

-- p_action: 'seen' (on screen in the feed, many posts at once), 'open' (the
-- post or event screen) or 'push' (opened by tapping a notification).
create or replace function public.record_activity(p_kind text, p_ref_ids text[], p_action text)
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
  if p_kind not in ('post', 'event') or p_action not in ('seen', 'open', 'push') then
    raise exception 'invalid_activity' using errcode = '22023';
  end if;

  insert into public.activity_views (profile_id, kind, ref_id, opened_at, push_opened_at)
  select v_profile, p_kind, r.ref_id,
         case when p_action in ('open', 'push') then now() end,
         case when p_action = 'push' then now() end
  from (
    select distinct u.ref_id
    from unnest(p_ref_ids[1:100]) as u (ref_id)
    where u.ref_id ~ (case when p_kind = 'post' then '^[0-9a-f-]{36}$' else '^forum-event-[0-9]+$' end)
  ) r
  on conflict (profile_id, kind, ref_id) do update
    set opened_at = coalesce(activity_views.opened_at, excluded.opened_at),
        push_opened_at = coalesce(activity_views.push_opened_at, excluded.push_opened_at);
end;
$$;

-- Admins: who has notifications on, and the last 30 posts and events that were
-- notified about or looked at.
create or replace function public.admin_push_overview()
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

  return jsonb_build_object(
    'people', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', p.full_name,
        'devices', (
          select coalesce(jsonb_agg(distinct
            case
              when s.user_agent ilike '%android%' then 'Android'
              when s.user_agent ilike '%iphone%' or s.user_agent ilike '%ipad%' then 'iPhone'
              else 'komputer'
            end), '[]'::jsonb)
          from public.push_subscriptions s where s.profile_id = p.id
        )
      )), '[]'::jsonb)
      from public.profiles p
      join auth.users u on u.id = p.id
      where u.email_confirmed_at is not null
    ),
    'items', (
      with refs as (
        select kind, ref_id from public.push_sends
        union
        select kind, ref_id from public.activity_views
      ),
      items as (
        select
          r.kind,
          r.ref_id,
          case when r.kind = 'post' then coalesce(a.full_name, fp.external_author_name) else e.title end as title,
          case when r.kind = 'post' then fp.body end as body,
          coalesce(
            (select min(s.sent_at) from public.push_sends s where s.kind = r.kind and s.ref_id = r.ref_id),
            fp.created_at,
            (select min(v.seen_at) from public.activity_views v where v.kind = r.kind and v.ref_id = r.ref_id)
          ) as at
        from refs r
        left join public.feed_posts fp on r.kind = 'post' and fp.id::text = r.ref_id
        left join public.profiles a on a.id = fp.author_id
        left join public.push_forum_events_seen e on r.kind = 'event' and e.event_id = r.ref_id
        -- A deleted post has nothing to show.
        where r.kind = 'event' or fp.id is not null
        order by 5 desc
        limit 30
      )
      select coalesce(jsonb_agg(jsonb_build_object(
        'kind', i.kind,
        'refId', i.ref_id,
        'title', i.title,
        'text', left(i.body, 200),
        'at', i.at,
        'sent', (
          select coalesce(jsonb_agg(p.full_name), '[]'::jsonb)
          from public.push_sends s join public.profiles p on p.id = s.profile_id
          where s.kind = i.kind and s.ref_id = i.ref_id
        ),
        'fromPush', (
          select coalesce(jsonb_agg(p.full_name), '[]'::jsonb)
          from public.activity_views v join public.profiles p on p.id = v.profile_id
          where v.kind = i.kind and v.ref_id = i.ref_id and v.push_opened_at is not null
        ),
        'opened', (
          select coalesce(jsonb_agg(p.full_name), '[]'::jsonb)
          from public.activity_views v join public.profiles p on p.id = v.profile_id
          where v.kind = i.kind and v.ref_id = i.ref_id and v.opened_at is not null
        ),
        'seen', (
          select coalesce(jsonb_agg(p.full_name), '[]'::jsonb)
          from public.activity_views v join public.profiles p on p.id = v.profile_id
          where v.kind = i.kind and v.ref_id = i.ref_id
        )
      ) order by i.at desc), '[]'::jsonb)
      from items i
    )
  );
end;
$$;

revoke all on function public.record_activity(text, text[], text) from public, anon;
revoke all on function public.admin_push_overview() from public, anon;
grant execute on function public.record_activity(text, text[], text) to authenticated;
grant execute on function public.admin_push_overview() to authenticated;
