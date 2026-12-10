#!/usr/bin/env bash
# Wdrożenie powiadomień o zmianach w wydarzeniach na orbit: migracja 052, nowa
# wersja funkcji push_new_events i pierwszy przebieg, który tylko zapisuje
# obecne treści (o zmianach nic nie wysyła). Uruchamia użytkownik (hasło sudo).
#
# Użycie: git -C /home/waysker/e-Kantorek-sync pull --ff-only && \
#         bash /home/waysker/e-Kantorek-sync/deploy/orbit/push-event-changes-setup.sh
set -euo pipefail

STACK=/home/waysker/supabase-selfhost-test
SYNC=/home/waysker/e-Kantorek-sync
COMPOSE=(sudo docker compose -f "$STACK/docker-compose.yml" -f "$STACK/docker-compose.orbit-quick.yml")
MIGRATION="$SYNC/app/supabase/migrations/052_event_change_push.sql"

cd "$SYNC"
git log -1 --oneline
test -f "$MIGRATION" || { echo "Brak migracji 052 w checkoucie (git pull?)." >&2; exit 1; }

echo "== 1. Migracja 052"
sudo docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 < "$MIGRATION"
sudo docker exec supabase-db psql -U postgres -d postgres -c "notify pgrst, 'reload schema'"

echo "== 2. Funkcja push_new_events (kopia poprzedniej: $STACK/push_new_events.bak-052)"
rm -rf "$STACK/push_new_events.bak-052"
cp -r "$STACK/volumes/functions/push_new_events" "$STACK/push_new_events.bak-052"
rm -rf "$STACK/volumes/functions/push_new_events"
cp -r app/supabase/functions/push_new_events "$STACK/volumes/functions/push_new_events"
"${COMPOSE[@]}" restart functions
sleep 5

echo "== 3. Zapis obecnych treści (zwykły przebieg)"
bash deploy/orbit/push-test.sh run
echo "Gotowe."
