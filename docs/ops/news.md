# Wiadomości o nowościach

Migracja `048_news_seen.sql` (do zastosowania na orbit przed wdrożeniem aplikacji).

- Wpisy żyją w kodzie: `app/src/news/entries.ts`. Nowa funkcja = nowy wpis na końcu z kolejnym numerem i podniesione `LATEST_NEWS_ID`. Numerów nie zmieniamy.
- Karta „Nowość w aplikacji” na Start pokazuje wpisy nowsze niż ostatnio zamknięte przez osobę (`news_seen`; „Rozumiem” zapisuje to w bazie, więc działa na każdym urządzeniu). Pełna lista: Ja → „Wiadomości”.
- Konta istniejące w chwili migracji zaczynają od 0 (zobaczą wszystkie wpisy). Konta założone później startują „na bieżąco”, bez historii.
- Wpis może mieć obraz lub krótki filmik (`media`): plik w `app/public/news/`, w kodzie `src: "/news/plik.webm"`. Filmik (WebM/MP4, tylko web) rusza sam, bez dźwięku, w pętli; przy ustawieniu „ogranicz ruch” pokazuje się z przyciskami. GIF/PNG/WebP jako `kind: "image"`. Najlepiej do ok. 1 MB, bo plik pobiera się razem ze stroną.
- Wpis może mieć przycisk otwierający funkcję (`action.route`).
