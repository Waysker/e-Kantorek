# Kanał iCal z wydarzeniami

Funkcja `calendar_feed` wystawia wszystkie wydarzenia z forum jako jeden kalendarz iCal, który można dodać do Google Calendar, iPhone'a albo innej aplikacji. Czyta go też `kalendar`.

Adres: `https://e-kantorek-supabase.waysker.fyi/functions/v1/calendar_feed?token=<klucz>`

- W kanale są tytuł (bez daty z forum), dzień, miejsce i godzinówka. Bez nazwisk, deklaracji i reszty opisu.
- Godzinówka to linie zaczynające się od godziny („16:00 - zbiórka”), z opisu wątku albo z najnowszego późniejszego posta autora, który ma co najmniej dwie takie linie. Początek to pierwsza godzina, koniec to ostatnia + 2 h (albo koniec podanego zakresu).
- Bez godzinówki wydarzenie jest całodniowe, a to, co wątek mówi pod „Godzina:”, trafia do opisu.
- Zakres jak w snapshocie forum: wydarzenie, które z niego wypadnie, znika też z kanału.
- Klucz jest jeden dla wszystkich i działa jak hasło. Wyciek: nowy klucz i nowy adres u każdego.

## Wdrożenie

1. Klucz (KeePass `ekantorek/calendar-feed`): `secret.ps1 genpush -Entry ekantorek/calendar-feed -Target /home/waysker/supabase-selfhost-test/.env -Key CALENDAR_FEED_TOKEN`
2. Po scaleniu i `git pull` w `/home/waysker/e-Kantorek-sync`: `bash /home/waysker/e-Kantorek-sync/deploy/orbit/calendar-feed-setup.sh`

Zmiana klucza: wpisać nowy w `.env` i uruchomić skrypt jeszcze raz.

Wycofanie: usunąć linię `CALENDAR_FEED_TOKEN` z `docker-compose.orbit-quick.yml` i katalog `volumes/functions/calendar_feed`, potem `docker compose … up -d functions`.
