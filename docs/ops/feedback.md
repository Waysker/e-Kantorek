# Zgłoszenia błędów i pomysłów

Migracja `049_feedback.sql` (do zastosowania na orbit przed wdrożeniem aplikacji).

- Członek: Ja → „Zgłoś błąd lub pomysł” (`FeedbackScreen`). Widzi tam swoje zgłoszenia, ich status i odpowiedź.
- Administrator: Zarząd → „Zgłoszenia” (`FeedbackInboxScreen`). Ustawia status (Czeka / W planach / Zrobione / Nie zrobimy) i opcjonalną odpowiedź.
- Dane: tabela `feedback_reports`, tylko przez RPC (`submit_feedback`, `my_feedback`, `admin_feedback_list`, `admin_set_feedback`). Limit 10 zgłoszeń na godzinę na osobę. Przy zgłoszeniu zapisuje się nazwa ekranu, z którego je wysłano, i przeglądarka.
- Zapowiedź w Wiadomościach: wpis nr 2 w `app/src/news/entries.ts`.
