# Wiadomości o nowościach

Migracja `048_news_seen.sql` (do zastosowania na orbit przed wdrożeniem aplikacji).

- Wpisy żyją w kodzie: `app/src/news/entries.ts`. Nowa funkcja = nowy wpis na końcu z kolejnym numerem i podniesione `LATEST_NEWS_ID`. Numerów nie zmieniamy.
- Karta „Nowość w aplikacji” na Start pokazuje wpisy nowsze niż ostatnio zamknięte przez osobę (`news_seen`; „Rozumiem” zapisuje to w bazie, więc działa na każdym urządzeniu). Pełna lista: Ja → „Wiadomości”.
- Konta istniejące w chwili migracji zaczynają od 0 (zobaczą wszystkie wpisy). Konta założone później startują „na bieżąco”, bez historii.
- Wpis o funkcji tylko dla jednej grupy dostaje `roles: ["board", "admin"]` (role główne). Inni nie widzą go ani na Start, ani w Ja → Wiadomości. Bez `roles` wpis jest dla wszystkich. Zamknięcie karty zapisuje numer najnowszego wpisu, więc kto dostanie rolę później, nie zobaczy wcześniejszych wpisów dla tej roli.
- Wpis może mieć przycisk otwierający funkcję (`action.route`).
