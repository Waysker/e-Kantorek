---
name: ekantorek-ops
description: "Operacje e-Kantorka na serwerze orbit: diagnoza forum sync (dane stare, czerwony baner, brak wydarzeń, niezmapowani), zmiany w bazie Supabase (SQL, migracje, mapping instrumentów, RPC), auth i SMTP. Użyj przy sprawdzaniu stanu produkcji e-Kantorka albo przygotowaniu zmiany w bazie. Dostęp i zasady sudo: /orbit. Wywołanie: /ekantorek-ops."
---

# ekantorek-ops

Dostęp do serwera, zasady `sudo`, odczyt bazy przez `orbit-psql` i co działa bez hasła: skill `/orbit`. Przeczytaj go najpierw. Tu tylko to, co dotyczy e-Kantorka. Ścieżki niżej są bezwzględne, bo skill bywa czytany z innych repo.

## Sekrety

Nie czytaj: `/etc/ekantorek/forum-sync.env` (m.in. login i hasło do forum, klucz service-role), `~/supabase-selfhost-test/.env`. Snapshot i `unmapped.json` czytaj przez `jq`/`head`, nie całe.

## Procedury

Przeczytaj właściwy plik przed działaniem, nie z pamięci:

- **Diagnoza forum sync**: `C:/Users/Waysker/e-Kantorek/.claude/skills/ekantorek-ops/reference/forum-sync.md`
- **Zmiana w bazie** (SQL, migracje, mapping instrumentów, RPC): `C:/Users/Waysker/e-Kantorek/.claude/skills/ekantorek-ops/reference/database.md`
- **Auth, SMTP, tunel Cloudflare**: `C:/Users/Waysker/e-Kantorek/docs/ops/cloudflare-tunnel-supabase-self-hosting.md` oraz `docker compose ... logs --tail=100 auth` (pełne polecenie w `/orbit`).
