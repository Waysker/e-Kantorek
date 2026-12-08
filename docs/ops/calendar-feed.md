# Kanał iCal z wydarzeniami

Funkcja `calendar_feed` wystawia wszystkie wydarzenia z forum jako jeden kalendarz iCal, który można dodać do Google Calendar, iPhone'a albo innej aplikacji. Czyta go też `kalendar`.

Adres: `https://e-kantorek-supabase.waysker.fyi/functions/v1/calendar_feed?token=<klucz>`

- W kanale są tylko tytuł (bez daty z forum), początek i miejsce. Bez nazwisk, deklaracji i opisów.
- Koniec to zawsze początek + 3 godziny, a wydarzenie bez „godzina:” na forum ma 19:00.
- Zakres jak w snapshocie forum: wydarzenie, które z niego wypadnie, znika też z kanału.
- Klucz jest jeden dla wszystkich i działa jak hasło. Wyciek: nowy klucz i nowy adres u każdego.

## Wdrożenie

1. Klucz (KeePass `ekantorek/calendar-feed`): `secret.ps1 genpush -Entry ekantorek/calendar-feed -Target /home/waysker/supabase-selfhost-test/.env -Key CALENDAR_FEED_TOKEN`
2. Po scaleniu i `git pull` w `/home/waysker/e-Kantorek-sync`: `bash /home/waysker/e-Kantorek-sync/deploy/orbit/calendar-feed-setup.sh`

Zmiana klucza: wpisać nowy w `.env` i uruchomić skrypt jeszcze raz.

Wycofanie: usunąć linię `CALENDAR_FEED_TOKEN` z `docker-compose.orbit-quick.yml` i katalog `volumes/functions/calendar_feed`, potem `docker compose … up -d functions`.
