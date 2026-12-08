# Kanał iCal z wydarzeniami

Funkcja `calendar_feed` wystawia wszystkie wydarzenia z forum jako jeden kalendarz iCal, który można dodać do Google Calendar, iPhone'a albo innej aplikacji. Czyta go też `kalendar`.

Adres: `https://e-kantorek-supabase.waysker.fyi/functions/v1/calendar_feed?token=<klucz>`

- W kanale są tytuł (bez daty z forum), dzień, godziny, miejsce i tekst autora wątku (opis i jego późniejsze posty). Bez deklaracji i cudzych odpowiedzi; nazwisk kanał nie dodaje, ale mogą być w samym tekście.
- Godziny pochodzą z godzinówki: linie z godziną („16:00 - zbiórka”, „wyjazd koło 18”, „18-19 - start”), z opisu wątku albo z późniejszego posta autora. Godzina bez minut liczy się tylko w linii o zbiórce, wyjeździe, starcie itp., a „15-20 minut” czy „20 osób” nie są godzinami. Początek to najwcześniejsza godzina, koniec to ostatnia + 2 h (albo koniec podanego zakresu).
- Bez żadnej godziny wydarzenie jest całodniowe.
- Zakres jak w snapshocie forum: wydarzenie, które z niego wypadnie, znika też z kanału.
- Klucz jest jeden dla wszystkich i działa jak hasło. Wyciek: nowy klucz i nowy adres u każdego.

## Wdrożenie

1. Klucz (KeePass `ekantorek/calendar-feed`): `secret.ps1 genpush -Entry ekantorek/calendar-feed -Target /home/waysker/supabase-selfhost-test/.env -Key CALENDAR_FEED_TOKEN`
2. Po scaleniu i `git pull` w `/home/waysker/e-Kantorek-sync`: `bash /home/waysker/e-Kantorek-sync/deploy/orbit/calendar-feed-setup.sh`

Zmiana klucza: wpisać nowy w `.env` i uruchomić skrypt jeszcze raz.

Wycofanie: usunąć linię `CALENDAR_FEED_TOKEN` z `docker-compose.orbit-quick.yml` i katalog `volumes/functions/calendar_feed`, potem `docker compose … up -d functions`.
