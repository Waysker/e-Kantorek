# Kantorek (feed)

Tablica orkiestry w aplikacji, jak grupa na Facebooku: wpisy, komentarze, „Lubię to”,
ankiety, zdjęcia i pliki. Wzorzec: Partytura → Patterns → Kantorek (feed). Zakładka
„Kantorek” między Wydarzeniami a Zarządem.

## Kto co może

- Każdy zalogowany: pisze wpisy i komentarze, lubi, głosuje; edytuje i usuwa swoje.
- Zarząd i admin (`profiles.role` board / zarzad / admin): przypina, odpina i usuwa
  dowolny wpis i komentarz.

## Dane

- Migracja `035_feed.sql`: `feed_posts`, `feed_comments`, `feed_reactions`, `feed_polls`,
  `feed_poll_options`, `feed_poll_votes`, `feed_attachments`, kolumna
  `push_subscriptions.topics`. Klienci tylko czytają tabele; każdy zapis idzie przez RPC
  (`create_feed_post`, `vote_feed_poll`, `toggle_feed_reaction`, …), które biorą autora z
  `auth.uid()`. Odczyt: `list_feed`, `get_feed_post`, `feed_people`.
- Wyszukiwarka (migracja 044): `search_feed(p_query)` zwraca wpisy, w których tekst, komentarze,
  ankieta albo nazwiska autorów zawierają każde wpisane słowo (bez wielkości liter i polskich znaków,
  `feed_search_key`), od najnowszych, najwyżej 50. Od 2 liter; pole nad listą w Kantorku.
- Migracja `036_feed_storage.sql` (jako `supabase_admin`): prywatny bucket `feed`
  (10 MB, zdjęcia, PDF, arkusze, dokumenty) i zasady: każdy członek czyta, zapisuje i usuwa
  tylko w folderze `<swoje uid>/`. Aplikacja pokazuje pliki przez podpisane linki (1 h).
  Zdjęcia zmniejsza do 1600 px (JPEG) przed wysłaniem.
- Usunięcie wpisu przez autora kasuje też jego pliki; usunięcie przez zarząd zostawia pliki
  w Storage (bez wpisu nikt ich nie widzi).

## Powiadomienia

`push_new_events` (cron co 5 min) po wydarzeniach z forum bierze wpisy bez `notified_at`
(`claim_feed_posts_for_push`) i wysyła „Nowy wpis: <autor>” z pierwszą linią tekstu.
Nie do autora, nie o komentarzach, nie o wpisach starszych niż doba. Więcej niż 3 naraz →
jedno zbiorcze. Kto chce: `push_subscriptions.topics` (`new_event`, `new_post`),
ustawiane w Ja → Powiadomienia; karta na Start włącza oba.

## Wdrożenie

1. Scalić PR, `git -C /home/waysker/e-Kantorek-sync pull --ff-only`.
2. `bash /home/waysker/e-Kantorek-sync/deploy/orbit/feed-setup.sh` (migracje 035 i 036,
   funkcja, restart, sprawdzenie).
3. Deploy frontu (`Deploy Web Production`). Dopiero po kroku 2: front woła nowe RPC.

## Sprawdzanie (odczyt)

`select count(*) from feed_posts;`, `select id, created_at, notified_at from feed_posts order by created_at desc limit 5;`,
`select id from storage.buckets;`.

## Facebook („Wirtualny kantorek”)

Wpisy z grupy kopiuje bot (niżej). Ręczny import (formularz „Import z Facebooka”, RPC
`import_feed_post`, import ze zrzutów) usunięty w migracji 043; z niego zostały kolumny z 037
(`source = 'facebook'`, nazwisko autora z FB, link, polubienia z FB, zamknięte ankiety z głosami
z FB) i łączenie z kontem z 038.

Połączony wpis pokazuje nazwisko z konta i należy do tej osoby (może go edytować i usunąć). Na
wpisie z FB zarząd ma „Połącz z kontem” / „Odłącz od konta” (`set_feed_author`, lista kont
`feed_list_members`: tylko zarząd, konta z potwierdzonym e-mailem). Wpisy z FB bez konta poprawia
i usuwa zarząd.

### Automatyczna kopia (bot)

Bot na orbit (timer `ekantorek-facebook-sync`, co 30 min) czyta grupę osobnym kontem FB (ryzyko
blokady konta przyjęte świadomie) i dla każdego wpisu od `FACEBOOK_SYNC_SINCE` woła
`sync_facebook_post` (migracja `041_feed_facebook_sync.sql`, tylko `service_role`). Nowy wpis
dodaje, a w znanym aktualizuje polubienia, głosy w ankiecie, treść i dopisuje nowe komentarze.
Zasady:

- Dopasowanie po identyfikatorze FB (`external_id`). Wpis przeniesiony wcześniej ręcznie bot
  rozpoznaje po identyfikatorze w linku albo po `external_id` ustawionym w SQL; inaczej by się
  zdublował.
- Nowy wpis lub komentarz bot łączy z kontem tylko wtedy, gdy dokładnie jedno konto (z potwierdzonym
  e-mailem) ma to samo imię i nazwisko, porównane jak w formularzu importu (bez wielkości liter,
  polskich znaków i interpunkcji). Zdrobnienia („Kasia” vs „Katarzyna”) i powtarzające się nazwiska
  zostają dla zarządu. Bot nie zmienia połączenia istniejącego wpisu ani treści poprawionej przez
  zarząd.
- „Połącz z kontem” na wpisie z FB zatwierdza nazwisko raz na zawsze (migracja 042, tabela
  `feed_facebook_name_links`): wszystkie wpisy i komentarze z tym nazwiskiem z FB, także przyszłe,
  idą do wybranego konta (np. „Ania Raczkowska” z FB → konto „Anna Raczkowska”). „Odłącz od konta”
  zapomina nazwisko i odłącza wszystko, co z niego połączono. Połączenia zrobione ręcznie przed 042
  migracja przyjęła jako zatwierdzone.
- Usunięte w aplikacji nie wraca (`feed_facebook_tombstones`). Kto nie chce kopii swoich wpisów
  i komentarzy: `insert into feed_facebook_excluded_authors (name) values ('Imię Nazwisko');`
  (nazwisko jak na FB, bez znaczenia wielkość liter i polskie znaki), a istniejące usuwa zarząd.
- Świeży wpis (do doby) wysyła push „Nowy wpis: <autor z FB>”; starsze i komentarze nie.
- Zdjęć i filmów bot nie kopiuje: w treści jest dopisek „(zdjęcie na Facebooku)”, a linki i pliki
  z FB jako adres pod tekstem. Odpowiedzi na komentarze są zwykłymi komentarzami (po dacie).
- Komentarze: z listy grupy widać 1–2 na wpis; wpis młodszy niż `FACEBOOK_SYNC_COMMENT_DAYS`, który
  ma ich więcej, bot otwiera osobno.
- Kto polubił (migracja 043): bot otwiera „kto zareagował” przy wpisie (klika tylko ikonki reakcji,
  nigdy „Lubię to”) i zapisuje listę w `feed_facebook_reactions` z datą w
  `feed_posts.likes_synced_at`. Raz na wpis; ponownie tylko gdy wpis ma mniej niż
  `FACEBOOK_SYNC_LIKE_DAYS` (14) dni i liczba się zmieniła. Osoba z FB połączona z kontem (042 albo
  jedno konto o tym nazwisku) liczy się jak polubienie tego członka: w „kto polubił” z nazwiskiem z
  konta, a jej polubienie w aplikacji nie liczy się drugi raz. Bot otwiera najwyżej
  `FACEBOOK_SYNC_POST_VISITS` (6) wpisów na przebieg (komentarze, polubienia i ankiety razem).
- Kto głosował w ankiecie (migracja 044): bot rozwija „See All” i klika procent przy każdej opcji z
  głosami (otwiera listę głosujących; nigdy samą opcję, to byłby głos), przewija listę do końca i
  zapisuje ją w `feed_facebook_poll_voters` z datą w `feed_posts.poll_voters_synced_at`. Kiedy
  ponownie: jak przy polubieniach (zmiana łącznej liczby głosów, wpis młodszy niż 14 dni). Dopiero
  wtedy liczba przy opcji w aplikacji otwiera listę (`poll.votersListed`), z nazwiskiem z konta dla
  osób połączonych.
- Awatary (043): członek połączony z FB, który nie ma zdjęcia w aplikacji, dostaje zdjęcie
  profilowe z FB (200 px, z profilu na FB; `avatars/<uid>/facebook-<n>.jpg`), raz.
  `feed_facebook_avatar_done` pamięta, kogo obsłużono, więc zdjęcie ustawione lub usunięte później
  przez członka zostaje. Najwyżej `FACEBOOK_SYNC_AVATARS` (2) profile na przebieg.
- Gdy FB pokaże logowanie lub checkpoint, bot kończy z kodem 3, a `notify-facebook.sh` wysyła
  ntfy „bot Facebooka wylogowany” (co 24 h). Bot nie obchodzi CAPTCHy ani weryfikacji.

### Historia grupy (migracja 045)

Zwykły przebieg widzi tylko najnowsze wpisy. Całą historię (ponad 2100 wpisów od lutego 2016) kopiuje
jednorazowo `install.sh history`: przewija grupę do pierwszego wpisu i wysyła to, co pokazuje lista
(treść, liczba polubień, wyniki ankiet, 1–2 komentarze), bez obrazków w przeglądarce; ok. pół godziny, przeglądarka dostaje 4 GB pamięci (3 GB nie wystarczyło),
w tle (`journalctl -u ekantorek-facebook-history -f`), timer w tym czasie stoi i potem wraca.
Powtórne uruchomienie jest bezpieczne. Komentarze, listy polubień i głosujących starych wpisów
dociąga potem zwykły przebieg z kolejki (`facebook_backfill_queue`, `FACEBOOK_SYNC_BACKFILL` = 10 na
przebieg, nowe wpisy najpierw; po 3 nieudanych próbach wpis jest pomijany), więc całość trwa ok.
3 dni. Ankiety z FB mogą mieć do 100 opcji; aplikacja pokazuje 10 z największą liczbą głosów i
„Pokaż wszystkie”. Stare wpisy nie wysyłają powiadomień.

    ssh -t orbit 'cd ~/e-Kantorek-sync && git pull --ff-only && sudo bash deploy/orbit/facebook-sync/install.sh history'

Pliki w `deploy/orbit/facebook-sync/`: `sync.mjs` (bot, `--dry-run` wypisuje wpisy bez wysyłania),
`lib/parse.mjs` (odczyt danych FB, testy `npm test`), `login.mjs` (logowanie konta bota w oknie na
PC, zapisuje sesję), `capture.mjs` (próbki odpowiedzi FB do poprawiania parsera; mają dane członków:
poza repo i usunąć po użyciu). Gdy FB zmieni strukturę i bot przestanie widzieć wpisy („No posts
found”), zebrać nowe próbki `capture.mjs` i poprawić `lib/parse.mjs`.

Wersja `playwright` w `package.json` musi być równa tagowi obrazu
`mcr.microsoft.com/playwright:vX-noble` w `ekantorek-facebook-sync.service`. Po zmianie wersji
usunąć `node_modules` w checkoucie na orbit (zainstaluje się przy następnym przebiegu).

Wdrożenie: `deploy/orbit/facebook-sync/install.sh` (opis w nagłówku). Z PC:

    scp C:\Users\Waysker\.ekantorek\facebook-state.json orbit:/tmp/facebook-state.json
    ssh -t orbit 'cd ~/e-Kantorek-sync && git pull --ff-only && sudo bash deploy/orbit/facebook-sync/install.sh install'

`install` robi migrację 041, łączy 4 wpisy przeniesione ręcznie z ich numerami na FB (treść i
komentarze z FB je nadpisują, połączenie z kontem zostaje), tworzy `/etc/ekantorek/facebook-sync.env`
(Supabase i ntfy z `forum-sync.env`), instaluje sesję, notifier i unity, i uruchamia bota raz z
szerokim zasięgiem. Potem `install.sh enable` (zwykły zasięg, timer). Po ponownym logowaniu konta
bota (`login.mjs`): `scp` jak wyżej i `install.sh session`. Lokalną kopię sesji usunąć po wdrożeniu.

Wdrożenie 044 (najpierw baza, potem front i bot przez `git pull`): `sudo docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < /home/waysker/e-Kantorek-sync/app/supabase/migrations/044_feed_search_poll_voters.sql`, potem `Deploy Web Production`.

Wdrożenie 043 (najpierw baza, potem front i bot przez `git pull`): `sudo docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < /home/waysker/e-Kantorek-sync/app/supabase/migrations/043_feed_facebook_likes_avatars.sql`.

Wdrożenie 042 (najpierw baza, potem front): `sudo docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < /home/waysker/e-Kantorek-sync/app/supabase/migrations/042_feed_facebook_name_links.sql`, potem `Deploy Web Production`.

Sprawdzanie (odczyt): `select facebook_name, profile_id from feed_facebook_name_links;`, `journalctl -u ekantorek-facebook-sync.service -n 30`,
`select count(*), max(created_at) from feed_posts where external_id is not null;`.

Wycofanie: `systemctl disable --now ekantorek-facebook-sync.timer`. Skopiowane wpisy zostają;
usunąć je: `delete from feed_posts where source = 'facebook' and imported_by is null;` (zostawią
nagrobki, więc ponowne włączenie ich nie przywróci; wtedy `truncate feed_facebook_tombstones`).

## Zdjęcia profilowe (awatary)

Migracja `039_profile_avatars.sql` (jako `postgres`): tabela `profile_avatars` (zapis tylko przez
RPC `set_my_avatar` / `clear_my_avatar`, odczyt `get_my_avatar`) i `authorAvatarPath` w JSON-ach
wpisów i komentarzy. Migracja `040_avatars_storage.sql` (jako `supabase_admin`): prywatny bucket
`avatars` (do 1 MB, JPEG/PNG/WebP), każdy zapisuje i usuwa tylko w folderze `<uid>/`, czytają
wszyscy zalogowani; aplikacja pokazuje zdjęcia przez podpisane linki (1 h). Prywatny, a nie
publiczny, bo to zdjęcia członków: nie powinny być dostępne poza aplikacją. Aplikacja wysyła
kwadrat 256 px JPEG. Zdjęcia z Facebooka ustawia bot tylko osobom bez własnego (wyżej, 043).

Wdrożenie (najpierw baza, potem front):

    sudo docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < /home/waysker/e-Kantorek-sync/app/supabase/migrations/039_profile_avatars.sql
    sudo docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < /home/waysker/e-Kantorek-sync/app/supabase/migrations/040_avatars_storage.sql
