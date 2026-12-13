# Zatwierdzanie kont przez zarząd (projekt)

Stan: **zatwierdzanie kont niewdrożone** (2026-12-13), wdrożony tylko krok 0. Nowe konto nie widzi danych orkiestry, dopóki nie zatwierdzi go zarząd. Pilnuje tego baza, ekran tylko to pokazuje.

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

## Model (migracja `054_account_approval.sql`)

- `profiles.access_status`: `pending` (domyślnie) | `approved` | `blocked`, do tego `access_decided_at`, `access_decided_by`.
- `blocked` służy do odrzucenia obcego i odebrania dostępu byłemu członkowi. Konta nie kasujemy.
- Klient nie może zmienić tych kolumn: trigger jak `prevent_client_profile_role_change` (polityki pozwalają dziś na `insert` i `update` całego własnego wiersza, więc trigger obejmuje oba).
- `is_approved()`: `security definer`, `stable`, prawda dla `access_status = 'approved'`.
- `board_set_account_access(profile_id, status)`: dla `board` i `admin`; `approved` tylko przy potwierdzonym e-mailu; nie można zmienić siebie; zarząd nie blokuje `admin`. Każda zmiana trafia do `account_access_audit`.

Status jest osobno od `profile_forum_links.status`, bo ktoś bez konta na forum też może być członkiem.

### Gdzie sprawdzać

| Miejsce | Zmiana |
|---|---|
| Polityki `select` z `using (true)`: `forum_snapshot_cache`, `members`, `events`, `attendance_entries`, `app_attendance_entries`, `attendance_exclusions`, `attendance_sheet_cache`, `sheet_member_rows`, `sync_runs`, `sync_issues`, `forum_instrument_overrides`, 7 tabel `feed_*` | `using ((select public.is_approved()))` |
| Storage `feed` i `avatars`: odczyt i wgrywanie | warunek `is_approved()` |
| `feed_require_uid()`, `forum_identity_require_caller()` | wyjątek `not_approved` dla niezatwierdzonych (jedno miejsce dla większości RPC) |
| Pozostałe RPC `security definer` dostępne dla `authenticated` (m.in. `recent_event_changes`, `record_activity`, `register_push_subscription`, `set_my_avatar`, ponaglenia, panele zarządu) | jawne sprawdzenie w funkcji |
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
2. Aplikacja i funkcje Edge (działają także bez 054).
3. Migracja 054, od razu potem przejrzenie kolejki.
4. Kontrola kontem testowym `pending`: tabele i pliki zwracają pusto lub odmowę, RPC `not_approved`; po „Wpuść” wszystko wraca. Test SQL powinien też wyliczać polityki `select` z `using (true)` i kończyć się błędem, gdy jakaś zostanie.

Nowa tabela lub RPC po wdrożeniu musi używać `is_approved()`.

Wycofanie 054: przywrócić polityki `using (true)` i poprzednie wersje funkcji (kolumny mogą zostać).

## Do decyzji

- Kto zatwierdza: projekt zakłada `board` i `admin`, bez `section`.
- Czy istniejące konta bez `verified` naprawdę mają czekać (projekt: tak).
