# Wiadomości o nowościach

Migracja `048_news_seen.sql` (do zastosowania na orbit przed wdrożeniem aplikacji).

- Wpisy żyją w kodzie: `app/src/news/entries.ts`. Nowa funkcja = nowy wpis na końcu z kolejnym numerem i podniesione `LATEST_NEWS_ID`. Numerów nie zmieniamy.
- Karta „Nowość w aplikacji” na Start pokazuje wpisy nowsze niż ostatnio zamknięte przez osobę (`news_seen`; „Rozumiem” zapisuje to w bazie, więc działa na każdym urządzeniu). Pełna lista: Ja → „Wiadomości”.
- Konta istniejące w chwili migracji zaczynają od 0 (zobaczą wszystkie wpisy). Konta założone później startują „na bieżąco”, bez historii.
- Wpis może mieć przycisk otwierający funkcję (`action.route`).
