#!/usr/bin/env bash
# Wdrożenie metryk powiadomień na orbit: migracja 046 i nowa wersja funkcji
# push_new_events (zapisuje, do kogo poszło powiadomienie), próba na sucho.
# Uruchamia użytkownik (prosi o hasło sudo). Nie wypisuje sekretów.
#
# Użycie: git -C /home/waysker/e-Kantorek-sync pull --ff-only && \
#         bash /home/waysker/e-Kantorek-sync/deploy/orbit/push-metrics-setup.sh
set -euo pipefail

STACK=/home/waysker/supabase-selfhost-test
SYNC=/home/waysker/e-Kantorek-sync
COMPOSE=(sudo docker compose -f "$STACK/docker-compose.yml" -f "$STACK/docker-compose.orbit-quick.yml")
MIGRATION="$SYNC/app/supabase/migrations/046_notification_activity.sql"

cd "$SYNC"
git log -1 --oneline
test -f "$MIGRATION" || { echo "Brak migracji 046 w checkoucie (git pull?)." >&2; exit 1; }

echo "== 1. Migracja 046"
sudo docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 < "$MIGRATION"

echo "== 2. Funkcja push_new_events (kopia poprzedniej: $STACK/push_new_events.bak-046)"
rm -rf "$STACK/push_new_events.bak-046"
cp -r "$STACK/volumes/functions/push_new_events" "$STACK/push_new_events.bak-046"
rm -rf "$STACK/volumes/functions/push_new_events"
cp -r app/supabase/functions/push_new_events "$STACK/volumes/functions/push_new_events"
"${COMPOSE[@]}" restart functions
sleep 5

echo "== 3. Próba na sucho (nic nie wysyła)"
token="$(grep '^PUSH_NEW_EVENTS_FUNCTION_AUTH_TOKEN=' "$STACK/.env" | tail -1 | cut -d= -f2-)"
curl -sS -m 60 -X POST http://127.0.0.1:18080/functions/v1/push_new_events \
  -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" \
  -d '{"dryRun":true}'
echo
echo "Gotowe."
