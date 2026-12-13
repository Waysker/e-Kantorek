# Zatwierdzanie kont przez zarząd (projekt)

Stan (2026-12-13): na orbit są kroki 053 i 054; **zatwierdzanie kont jest w kodzie, ale niewdrożone** (migracje 055 i 056). Nowe konto nie widzi danych orkiestry, dopóki nie zatwierdzi go zarząd. Pilnuje tego baza, ekran tylko to pokazuje.

## Stan na produkcji (odczyt, 2026-12-13)

- Po potwierdzeniu e-maila konto czyta wszystko: wydarzenia i deklaracje, członków, obecności, mapowanie instrumentów, Wiadomości z załącznikami, zdjęcia profilowe. Może pisać wpisy i komentarze oraz połączyć się z dowolną wolną osobą z forum.
- 30 profili, 22 z połączeniem `verified`, 8 bez połączenia.
- **Sześć funkcji `security definer` bez sprawdzania wywołującego ma `execute` dla `anon`**, czyli bez logowania, z publicznym kluczem aplikacji (krok 0).
- Zadania `pg_cron` to trzy oczekiwane, adresy wywołań są nasze. To nie dowodzi, że funkcji nikt nie wywołał.

## Krok 0: odebrać dostęp bez logowania (osobno, najpierw)

**Wdrożone na orbit 2026-12-13** (migracja 053): żadna funkcja `security definer` nie ma już `execute` dla `anon`; synchronizacja i push dalej odpowiadają 200. Poniżej stan sprzed migracji.

Migracje 019 i 023 robią `revoke … from public`, ale Supabase nadaje `anon` i `authenticated` osobne uprawnienia, więc te zostały. Skutek według definicji (nie wywoływano): można założyć zadanie cron wysyłające żądanie HTTP pod dowolny adres, usunąć zadanie synchronizacji, przejąć kolejkę zapisu obecności i dopisać do niej wpisy.

Migracja `053_revoke_internal_rpc.sql`, dla funkcji: `schedule_sheet_to_supabase_sync`, `unschedule_sheet_to_supabase_sync`, `schedule_attendance_write_sheet_first_worker`, `unschedule_attendance_write_sheet_first_worker`, `claim_attendance_change_queue_items`, `enqueue_attendance_change_batch`:

```sql
revoke execute on function public.<nazwa>(<argumenty>) from public, anon, authenticated;
grant execute on function public.<nazwa>(<argumenty>) to service_role;
```

Aplikacja ich nie woła, a `attendance_write_sheet_first` używa `service_role`, więc nic nie powinno przestać działać. Wycofanie: `grant execute … to anon, authenticated`.

`admin_set_profile_role` i `send_event_attendance_reminders*` też są dostępne dla `anon`, ale same sprawdzają logowanie i rolę. Im też odebrać `anon` (`authenticated` zostaje).

Po migracji zapytanie kontrolne nie może zwrócić żadnej funkcji `security definer`:

```sql
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef and p.prorettype <> 'trigger'::regtype
  and has_function_privilege('anon', p.oid, 'execute');
```

## Rola przy rejestracji (054, wdrożone)

Produkcja miała starszą wersję `handle_new_auth_user_profile`, która brała rolę z danych rejestracji. `054_signup_role_member.sql` przywraca wersję z migracji 019 i wymusza `member` przy wstawianiu profilu przez klienta.

## Model (migracje `055_account_approval.sql` i `056_account_approval_storage.sql`)

- `profiles.access_status`: `pending` (domyślnie) | `approved` | `blocked`, do tego `access_decided_at`, `access_decided_by`.
- `blocked` służy do odrzucenia obcego i odebrania dostępu byłemu członkowi. Konta nie kasujemy.
- Klient nie może zmienić tych kolumn: trigger jak `prevent_client_profile_role_change` (polityki pozwalają dziś na `insert` i `update` całego własnego wiersza, więc trigger obejmuje oba).
- `is_approved()`: `security definer`, `stable`, prawda dla `access_status = 'approved'`.
- `board_set_account_access(profile_id, status)`: dla `board` i `admin`; `approved` tylko przy potwierdzonym e-mailu; nie można zmienić siebie; zarząd nie blokuje `admin`. Każda zmiana trafia do `account_access_audit`.

Status jest osobno od `profile_forum_links.status`, bo ktoś bez konta na forum też może być członkiem.

### Gdzie sprawdzać

Zamiast sprawdzenia w każdej funkcji RPC jest jedno przed każdym żądaniem API: `require_approved_request` (`pgrst.db_pre_request` roli `authenticator`). Niezatwierdzonemu zostają tylko `/profiles` (własny wiersz) i `/rpc/my_account_access`, więc nowe RPC są chronione same. Tabele i tak dostają `is_approved()`; nowa tabela musi go użyć, a Storage i funkcje Edge z `service_role` trzeba sprawdzać osobno.

| Miejsce | Zmiana |
|---|---|
| Polityki `select` z `using (true)`: `forum_snapshot_cache`, `members`, `events`, `attendance_entries`, `app_attendance_entries`, `attendance_exclusions`, `attendance_sheet_cache`, `sheet_member_rows`, `sync_runs`, `sync_issues`, `forum_instrument_overrides`, 7 tabel `feed_*` | `using ((select public.is_approved()))` |
| Storage `feed` i `avatars`: odczyt i wgrywanie | warunek `is_approved()` |
| Wszystkie RPC i tabele przez API | `require_approved_request` |
| `attendance_write_sheet_first`, `attendance_csv_export` (omijają RLS kluczem `service_role`) | odmowa 403 obok sprawdzenia roli |
| `push_new_events` | wysyłka tylko do zatwierdzonych (także subskrypcje sprzed blokady) |

Bez zmian: polityki „tylko własny wiersz” (`profiles`, `notifications` itd.), `calendar_feed` (własny token; po odejściu członka token trzeba zmienić, żeby stracił kalendarz).

Konto niezatwierdzone **nie widzi listy osób z forum** i nie dostaje automatycznego połączenia: obie rzeczy ujawniają nazwiska i pozwalają podszyć się przy rejestracji.

### Istniejące konta

Migracja ustawia `approved` kontom z połączeniem `verified` oraz rolom `section`, `board`, `admin`. Reszta (najwyżej 8) zostaje `pending` i czeka w kolejce. Przed wdrożeniem uprzedź zarząd, żeby przejrzał ją tego samego dnia.

## Aplikacja

- **Niezatwierdzony:** zamiast zakładek jeden ekran „Czekasz na dostęp”: imię, nazwisko, sekcja, e-mail, „Sprawdź ponownie”, „Wyloguj”. Dla `blocked`: „To konto nie ma dostępu. Napisz do zarządu.”
- **Zarząd → Osoby z forum → Konta:** na górze „Czekają na dostęp” z danymi z rejestracji i podpowiedzią osoby z forum (`forumIdentity.ts`). Akcje: „Wpuść” (z połączeniem `verified`, gdy osoba wybrana) i „Odrzuć”. Licznik na zakładce „Zarząd”.
- **Odebranie dostępu:** w „Role”, z potwierdzeniem.
- **Powiadomienie:** push do zarządu o nowym koncie z potwierdzonym e-mailem, w `push_new_events` obok zgłoszeń.
- Brak kolumny lub funkcji w bazie (aplikacja wdrożona przed migracją): traktuj jak `approved`.

Nowy ekran i karta najpierw trafiają do design systemu „Partytura” (za zgodą), potem do kodu.

## Kolejność wdrożenia


1. Migracja 053 (krok 0), zrobione.
2. Migracja 054 (rola przy rejestracji), zrobione.
3. Aplikacja i funkcje Edge `push_new_events`, `attendance_write_sheet_first`, `attendance_csv_export` (działają także bez 055).
4. Migracja 055 (jako `postgres`), potem 056 (jako `supabase_admin`), od razu potem przejrzenie kolejki.
5. Kontrola kontem testowym `pending`: tabele i pliki zwracają pusto lub odmowę, RPC `not_approved` (to potwierdza, że PostgREST wczytał `db_pre_request`); po „Wpuść” wszystko wraca.

Wycofanie 055/056: `alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';`, polityki z powrotem na `using (true)` (w Storage bez `is_approved()`); kolumny mogą zostać.

## Do decyzji

- Kto zatwierdza: projekt zakłada `board` i `admin`, bez `section`.
- Czy istniejące konta bez `verified` naprawdę mają czekać (projekt: tak).
