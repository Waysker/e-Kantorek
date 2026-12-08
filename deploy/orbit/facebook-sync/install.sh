#!/bin/bash
# Installs the Facebook copy on orbit (docs/ops/kantorek-feed.md → Automatyczna
# kopia z Facebooka). Run as root from the sync checkout after git pull:
#
#   sudo bash deploy/orbit/facebook-sync/install.sh install
#       migration 041, manual imports linked to their Facebook ids, env file
#       (Supabase and ntfy copied from forum-sync.env, wide range for the first
#       run), session from /tmp/facebook-state.json, notifier, units. Then runs
#       the bot once and shows the log. Does not enable the timer.
#   sudo bash deploy/orbit/facebook-sync/install.sh enable
#       normal range (3 pages, 30 days) and the timer on.
#   sudo bash deploy/orbit/facebook-sync/install.sh history
#       migration 045, the new unit, then copies the whole group history in the
#       background (about an hour; the timer is off meanwhile and comes back).
#       Log: journalctl -u ekantorek-facebook-history -f
#   sudo bash deploy/orbit/facebook-sync/install.sh session
#       replaces the session with /tmp/facebook-state.json (after login.mjs).
#
# Undo: systemctl disable --now ekantorek-facebook-sync.timer (copied posts stay).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
ENV_FILE=/etc/ekantorek/facebook-sync.env
STATE_DIR=/var/lib/ekantorek-facebook-sync
SESSION_TMP=/tmp/facebook-state.json

[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }

psql_postgres() { docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }

set_env() { # key value
  if grep -q "^$1=" "$ENV_FILE"; then sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"; else echo "$1=$2" >> "$ENV_FILE"; fi
}

install_session() {
  [ -s "$SESSION_TMP" ] || { echo "missing $SESSION_TMP (scp it from the PC first)" >&2; exit 1; }
  install -d -o 1000 -g 1000 -m 700 "$STATE_DIR"
  install -o 1000 -g 1000 -m 600 "$SESSION_TMP" "$STATE_DIR/facebook-state.json"
  shred -u "$SESSION_TMP" 2>/dev/null || rm -f "$SESSION_TMP"
  echo "session installed in $STATE_DIR"
}

case "${1:-}" in
  install)
    echo "== migration 041"
    psql_postgres < "$REPO/app/supabase/migrations/041_feed_facebook_sync.sql"

    echo "== manual imports -> Facebook ids (Facebook text and comments replace the manual copy)"
    psql_postgres <<'SQL'
begin;
with ids(day, author, fb) as (values
  ('2026-10-28'::date, 'Ania Raczkowska', '28982903224662775'),
  ('2026-10-31'::date, 'Ania Raczkowska', '29024768973809533'),
  ('2026-11-05'::date, 'Adrian Bator',    '29093502693602827'),
  ('2026-11-06'::date, 'Ania Raczkowska', '29112611201691976'))
update public.feed_posts p
set external_id = ids.fb, edited_at = null
from ids
where p.source = 'facebook' and p.external_id is null
  and p.created_at::date = ids.day and p.external_author_name = ids.author
  and not exists (select 1 from public.feed_posts q where q.external_id = ids.fb);
delete from public.feed_comments c
using public.feed_posts p
where c.post_id = p.id and c.external_id is null
  and p.external_id in ('28982903224662775', '29024768973809533', '29093502693602827', '29112611201691976');
select external_id, external_author_name, created_at::date from public.feed_posts where external_id is not null order by created_at;
commit;
SQL

    echo "== env file"
    if [ ! -f "$ENV_FILE" ]; then
      install -m 600 /dev/null "$ENV_FILE"
      grep -E '^(SUPABASE_URL|SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY|NTFY_SERVER|NTFY_TOPIC|NTFY_TOKEN)=' /etc/ekantorek/forum-sync.env >> "$ENV_FILE"
      set_env FACEBOOK_GROUP_ID 1006246299421843
      set_env FACEBOOK_SYNC_SINCE "${FACEBOOK_SYNC_SINCE:-2026-09-01}"
    fi
    set_env FACEBOOK_SYNC_SCROLLS 25
    set_env FACEBOOK_SYNC_COMMENT_DAYS 120
    awk -F= '{print "  " $1, "(" length($2) " chars)"}' "$ENV_FILE"

    echo "== session"
    install_session

    echo "== notifier and units"
    install -d -m 755 /usr/local/lib/ekantorek
    install -o root -g root -m 755 "$HERE/notify-facebook.sh" /usr/local/lib/ekantorek/notify-facebook.sh
    install -o root -g root -m 644 "$HERE/ekantorek-facebook-sync.service" "$HERE/ekantorek-facebook-sync.timer" /etc/systemd/system/
    systemctl daemon-reload

    echo "== first run (wide range, may take a few minutes)"
    systemctl start ekantorek-facebook-sync.service || true
    journalctl -u ekantorek-facebook-sync.service -n 25 --no-pager
    echo "If it ended with 'Facebook sync: ... created ...', run: sudo bash $0 enable"
    ;;
  enable)
    set_env FACEBOOK_SYNC_SCROLLS 3
    set_env FACEBOOK_SYNC_COMMENT_DAYS 30
    systemctl enable --now ekantorek-facebook-sync.timer
    systemctl list-timers ekantorek-facebook-sync.timer --no-pager
    ;;
  history)
    echo "== migration 045"
    psql_postgres < "$REPO/app/supabase/migrations/045_feed_facebook_history.sql"
    echo "== unit"
    install -o root -g root -m 644 "$HERE/ekantorek-facebook-sync.service" /etc/systemd/system/
    systemctl daemon-reload
    echo "== history run in the background"
    systemctl stop ekantorek-facebook-sync.timer
    while systemctl is-active --quiet ekantorek-facebook-sync.service \
       || [ "$(systemctl show -p ActiveState --value ekantorek-facebook-sync.service)" = activating ]; do sleep 10; done
    systemd-run --unit=ekantorek-facebook-history --collect /bin/sh -c "\
      /usr/bin/docker run --rm --name ekantorek-facebook-history \
        --user 1000:1000 --memory 4g --shm-size 1g --cap-drop ALL --security-opt no-new-privileges \
        --env-file $ENV_FILE -e HOME=/tmp -e FACEBOOK_STATE_FILE=/state/facebook-state.json \
        -v $REPO:/repo -v $STATE_DIR:/state -w /repo/deploy/orbit/facebook-sync \
        mcr.microsoft.com/playwright:v1.65.2-noble node sync.mjs --history; \
      systemctl start ekantorek-facebook-sync.timer"
    echo "started; log: journalctl -u ekantorek-facebook-history -f"
    ;;
  session)
    install_session
    ;;
  *)
    echo "usage: $0 install|enable|history|session" >&2
    exit 2
    ;;
esac
