# Zmiany w bazie na orbit

Postgres 17 w kontenerze `supabase-db`. **Odczyt** robisz sam przez `sudo -n /usr/local/sbin/orbit-psql` (read-only, SQL ze stdin, patrz skill `/orbit`). **Zapis** nie jest możliwy bez hasła sudo, więc zawsze idzie przez użytkownika.

## Przepływ

1. **Ustal cel** i sprawdź, czy robi to już RPC lub panel w aplikacji (np. mapping instrumentów: Zarząd → Osoby z forum → Do przypisania). Panel jest preferowany, bo zostawia ślad w `forum_instrument_mapping_audit`.
2. **Zmiana trwała (schemat, funkcje):** nowa migracja `C:/Users/Waysker/e-Kantorek/app/supabase/migrations/NNN_nazwa.sql`, kolejny numer po ostatnim (`ls app/supabase/migrations | tail -3`). Dodaj test SQL w `C:/Users/Waysker/e-Kantorek/app/scripts/sql-tests/` (PGlite, uruchamiany przez `npm test` w `app/` i w CI). Uruchom testy lokalnie przed oddaniem. Nowa kolumna lub tabela: sprawdź też polityki RLS i kod aplikacji, który ją czyta.
3. **Zmiana jednorazowa (dane):** przygotuj SQL w transakcji, z `select` sprawdzającym przed i po.
4. **Oddaj użytkownikowi** blok do uruchomienia na orbit (poniżej), poczekaj na wynik, zweryfikuj sam `select`em przez `orbit-psql`. Przed zapisem też zrób `select` z tym samym `where`, żeby pokazać, ile wierszy ruszy.

## Jak oddać SQL użytkownikowi

SQL ma apostrofy, więc nie wkładaj go do `ssh -t orbit '…'`. Zamiast tego:

1. Zapisz SQL do pliku (zmiana jednorazowa: w scratchpadzie, w transakcji `begin; … commit;`, z `select` przed i po; migracja: plik z repo).
2. Skopiuj go sam do katalogu roboczego na orbit (to nie zmienia działania usług): `ssh -o BatchMode=yes orbit 'mkdir -p ~/sql-pending' && scp <plik> orbit:sql-pending/`.
3. Daj użytkownikowi jedno polecenie (przekierowanie wykonuje się na orbit):
   ```powershell
   ssh -t orbit 'sudo docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < ~/sql-pending/NNN_nazwa.sql'
   ```
   Migracje Storage (bucket, zasady `storage.*`) idą jako `-U supabase_admin` (wzór: `C:/Users/Waysker/e-Kantorek/deploy/orbit/feed-setup.sh`).
4. Próba na sucho: ten sam plik z `rollback;` zamiast `commit;`.

Nie rób `git pull` w `/home/waysker/e-Kantorek-sync` tylko po to, żeby mieć plik migracji: to wdraża nowy kod synca (patrz `/orbit`, reguła 1).

## Pułapki

- `forum_instrument_overrides` (klucz `forum`, payload `{ byUid, byFullName, byUsername }`): `publish-instrument-overrides-to-supabase.mjs` z `FORUM_SYNC_FORCE_OVERRIDE_PUBLISH=1` scala dane i robi kopię w `.cache/forum-sync/`. `FORUM_SYNC_OVERRIDE_REPLACE=1` kasuje wpisy z panelu: tylko świadomie, po zgodzie.
- Zapisy bezpośrednie omijają audyt (`forum_instrument_mapping_audit`).
- Lista instrumentów jest w dwóch miejscach (SQL `set_forum_member_instrument` i `C:/Users/Waysker/e-Kantorek/app/src/domain/instruments.ts`): zmieniaj razem.
- Wpis zmapowania działa po następnym syncu (do ~20 min).
- Usunięcie jest nieodwracalne: przed `delete` zapisz zawartość (`select` do pliku w scratchpadzie).
