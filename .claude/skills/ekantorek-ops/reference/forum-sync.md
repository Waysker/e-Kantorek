# Forum sync: diagnoza

Timer `ekantorek-forum-sync` co ~20 min uruchamia `npm run forum:sync:publish` w jednorazowym kontenerze `node:24-slim`. Pełny opis i instalacja: `C:/Users/Waysker/e-Kantorek/deploy/orbit/forum-sync/README.md`.

## Kolejność (wszystko bez sudo)

1. **Czy timer żyje:** `systemctl list-timers ekantorek-forum-sync.timer --no-pager` (kolumny LAST i NEXT).
2. **Logi:** `journalctl -u ekantorek-forum-sync.service --since today --no-pager | tail -80`. Szukaj: `WARNING: N forum member(s) have no instrument mapping`, błędów logowania na forum, parsowania stron wątków, odmowy publikacji.
3. **Świeżość danych:** porównaj czas pliku `stat -c '%y' /home/waysker/e-Kantorek-sync/app/.cache/forum-sync/snapshot.json` z tym, co czyta aplikacja: `select snapshot_key, generated_at, updated_at from forum_snapshot_cache;` (przez `orbit-psql`). Świeży plik i stara tabela = publikacja odrzucona (punkt 4). Banner w aplikacji robi się czerwony, gdy dane są starsze niż 2 h.
4. **Odmowa publikacji podejrzanego snapshotu:** sync celowo nie publikuje, gdy snapshot wygląda na uszkodzony. Obejście `FORUM_PUBLISH_FORCE=1` (patrz `C:/Users/Waysker/e-Kantorek/app/scripts/publish-snapshot-to-supabase.mjs`) to decyzja użytkownika, nie Twoja.
5. **Niezmapowani:** `jq . /home/waysker/e-Kantorek-sync/app/.cache/forum-sync/unmapped.json`. Przypisanie robi zarząd w aplikacji (Zarząd → Osoby z forum → Do przypisania), szczegóły w `C:/Users/Waysker/e-Kantorek/docs/ops/forum-instrument-mapping.md`.
6. **Nieudany run** jest ponawiany przy następnym tiku, nie w pętli (żeby nie męczyć forum). Alerty ntfy po 2 kolejnych porażkach.

## Do oddania użytkownikowi (wymaga sudo)

- Ręczny run: `sudo systemctl start ekantorek-forum-sync`
- Pauza: `sudo systemctl stop ekantorek-forum-sync.timer`
- Aktualizacja kodu: `git -C /home/waysker/e-Kantorek-sync pull --ff-only` (bez sudo, ale zmiana stanu: zapytaj), potem przy zmianie `package-lock.json` krok 2 z README.

## Pułapki

- Lokalny `C:/Users/Waysker/e-Kantorek/app/src/data/generated/forumSnapshot.ts` jest stary i nie odzwierciedla produkcji. Prawda jest w `snapshot.json` na orbit i w tabeli `forum_snapshot_cache`.
- Checkout `/home/waysker/e-Kantorek-sync` bywa w tyle za `main` (2026-11-25: 25 commitów, m.in. bez poprawki scalania overrides przy force publish). Sprawdź `git -C /home/waysker/e-Kantorek-sync fetch -q && git -C /home/waysker/e-Kantorek-sync rev-list --count HEAD..origin/main`, zanim założysz, że produkcja ma kod z `main`. Aktualizacja to decyzja użytkownika.
- Orbit niedostępny: sync nie ostrzeże o tym (ntfy nie wykryje wyłączenia serwera), widać to tylko po banerze w aplikacji.
