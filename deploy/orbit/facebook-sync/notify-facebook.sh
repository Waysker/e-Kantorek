#!/bin/sh
# Notifier for the Facebook copy. Installed root-owned at
# /usr/local/lib/ekantorek/notify-facebook.sh; run by the service with its exit
# status. Env: NTFY_SERVER, NTFY_TOPIC, optional NTFY_TOKEN.
#   0  ok: one "works again" message after an outage
#   3  Facebook wants the bot to log in: alert at once, then every 24 h
#   *  failure: alert after 2 in a row, then every 6
set -u
STATE_DIR=/var/lib/ekantorek-facebook-sync-notify
mkdir -p "$STATE_DIR"
FAILS_FILE="$STATE_DIR/consecutive_failures"
LOGIN_FILE="$STATE_DIR/login_alerted_at"

fails=0
[ -f "$FAILS_FILE" ] && fails="$(cat "$FAILS_FILE" 2>/dev/null || echo 0)"
case "$fails" in ''|*[!0-9]*) fails=0 ;; esac

send() { # title, priority, tags, message
  [ -n "${NTFY_SERVER:-}" ] && [ -n "${NTFY_TOPIC:-}" ] || { echo "ntfy not configured; skipping"; return 0; }
  if [ -n "${NTFY_TOKEN:-}" ]; then
    curl -fsS -m 10 --retry 2 -o /dev/null -H "Authorization: Bearer $NTFY_TOKEN" \
      -H "Title: $1" -H "Priority: $2" -H "Tags: $3" -d "$4" "${NTFY_SERVER%/}/$NTFY_TOPIC" || true
  else
    curl -fsS -m 10 --retry 2 -o /dev/null \
      -H "Title: $1" -H "Priority: $2" -H "Tags: $3" -d "$4" "${NTFY_SERVER%/}/$NTFY_TOPIC" || true
  fi
}

case "${1:-}" in
  0)
    if [ "$fails" -ge 2 ] || [ -f "$LOGIN_FILE" ]; then
      send "e-Kantorek: kopia z Facebooka wrocila" default white_check_mark "Kopia grupy z Facebooka dziala ponownie."
    fi
    echo 0 > "$FAILS_FILE"
    rm -f "$LOGIN_FILE"
    ;;
  3)
    now="$(date +%s)"
    last=0
    [ -f "$LOGIN_FILE" ] && last="$(cat "$LOGIN_FILE" 2>/dev/null || echo 0)"
    case "$last" in ''|*[!0-9]*) last=0 ;; esac
    if [ $((now - last)) -ge 86400 ]; then
      send "e-Kantorek: bot Facebooka wylogowany" high key "Facebook chce ponownego logowania konta bota. Zaloguj je (deploy/orbit/facebook-sync/login.mjs) i podmien plik sesji. Bot nie obchodzi weryfikacji."
      echo "$now" > "$LOGIN_FILE"
    fi
    ;;
  *)
    fails=$((fails + 1))
    echo "$fails" > "$FAILS_FILE"
    if [ "$fails" -eq 2 ] || { [ "$fails" -gt 2 ] && [ $(( (fails - 2) % 6 )) -eq 0 ]; }; then
      send "e-Kantorek: kopia z Facebooka nie dziala" high warning "Nieudanych przebiegow z rzedu: $fails. Sprawdz: journalctl -u ekantorek-facebook-sync.service -n 50"
    fi
    ;;
esac
