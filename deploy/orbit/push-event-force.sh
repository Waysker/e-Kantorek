#!/usr/bin/env bash
# Wymusza powiadomienie "Zmiana: …" i podświetlenie, jakby organizator właśnie
# dopisał linie pasujące do wzorca: usuwa je z zapisanej treści wydarzenia i
# uruchamia przebieg. Wysyła do wszystkich z włączonymi powiadomieniami.
# Użycie: bash push-event-force.sh forum-event-1115 'bloczki'
set -euo pipefail
event="${1:?podaj id wydarzenia (forum-event-N)}"
pattern="${2:?podaj fragment linii, ktora ma byc nowa}"
[[ "$event" =~ ^forum-event-[0-9]+$ ]] || { echo "To nie jest id wydarzenia." >&2; exit 1; }
cd "$(dirname "$0")"

sudo docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -v event="$event" -v pattern="$pattern" <<'SQL'
update public.push_forum_events_seen
set content = jsonb_set(content, '{description}', to_jsonb(coalesce((
      select string_agg(line, E'\n' order by n)
      from regexp_split_to_table(content ->> 'description', E'\n') with ordinality as t(line, n)
      where line !~* :'pattern'
    ), ''))),
    changed_notified_at = null,
    previous_content = null
where event_id = :'event' and content is not null
returning event_id, title;
SQL

bash push-test.sh run
