#!/usr/bin/env bash
# Wdrożenie kanału iCal na orbit (docs/ops/calendar-feed.md). Uruchamia użytkownik
# (prosi o hasło sudo). Nie wypisuje sekretów. Ponowne uruchomienie jest bezpieczne.
#
# Wymaga CALENDAR_FEED_TOKEN w .env stacku (secret.ps1 genpush).
# Użycie: bash /home/waysker/e-Kantorek-sync/deploy/orbit/calendar-feed-setup.sh
set -euo pipefail

STACK=/home/waysker/supabase-selfhost-test
SYNC=/home/waysker/e-Kantorek-sync
OVERRIDE="$STACK/docker-compose.orbit-quick.yml"
COMPOSE=(sudo docker compose -f "$STACK/docker-compose.yml" -f "$OVERRIDE")

token="$(grep '^CALENDAR_FEED_TOKEN=' "$STACK/.env" | tail -1 | cut -d= -f2- | tr -d "'\"")"
[ -n "$token" ] || { echo "Brak CALENDAR_FEED_TOKEN w $STACK/.env (najpierw secret.ps1 genpush)." >&2; exit 1; }

echo "== 1. Kod funkcji"
test -f "$SYNC/app/supabase/functions/calendar_feed/index.ts" || { echo "Brak calendar_feed w checkoucie (git pull?)." >&2; exit 1; }
rm -rf "$STACK/volumes/functions/calendar_feed"
cp -r "$SYNC/app/supabase/functions/calendar_feed" "$STACK/volumes/functions/calendar_feed"

echo "== 2. Zmienna funkcji w docker-compose.orbit-quick.yml"
if grep -q "CALENDAR_FEED_TOKEN" "$OVERRIDE"; then
  echo "   już jest"
else
  anchor='      - PUSH_NEW_EVENTS_FUNCTION_AUTH_TOKEN=${PUSH_NEW_EVENTS_FUNCTION_AUTH_TOKEN}'
  grep -qF "$anchor" "$OVERRIDE" || { echo "Nie znaleziono miejsca na zmienną w $OVERRIDE." >&2; exit 1; }
  cp "$OVERRIDE" "$OVERRIDE.bak-calendar-feed"
  sed -i '/- PUSH_NEW_EVENTS_FUNCTION_AUTH_TOKEN=/a\      - CALENDAR_FEED_TOKEN=${CALENDAR_FEED_TOKEN}' "$OVERRIDE"
  echo "   dodana (kopia: docker-compose.orbit-quick.yml.bak-calendar-feed)"
fi

echo "== 3. Restart funkcji"
"${COMPOSE[@]}" up -d functions
sleep 5

echo "== 4. Sprawdzenie"
url=http://127.0.0.1:18080/functions/v1/calendar_feed
curl -sS -m 30 -o /dev/null -w "   bez klucza: %{http_code} (ma być 401)\n" "$url"
printf 'url = "%s?token=%s"\n' "$url" "$token" | curl -sS -m 60 -K - | grep -c '^BEGIN:VEVENT' | sed 's/^/   wydarzeń w kanale: /'
echo "Gotowe."
