# Zgłoszenia błędów i pomysłów

Migracja `049_feedback.sql` (do zastosowania na orbit przed wdrożeniem aplikacji).

- Członek: Ja → „Zgłoś błąd lub pomysł” (`FeedbackScreen`). Widzi tam swoje zgłoszenia, ich status i odpowiedź.
- Administrator: Zarząd → „Zgłoszenia” (`FeedbackInboxScreen`). Ustawia status (Czeka / W planach / Zrobione / Nie zrobimy) i opcjonalną odpowiedź.
- Dane: tabela `feedback_reports`, tylko przez RPC (`submit_feedback`, `my_feedback`, `admin_feedback_list`, `admin_set_feedback`). Limit 10 zgłoszeń na godzinę na osobę. Przy zgłoszeniu zapisuje się nazwa ekranu, z którego je wysłano, i przeglądarka.
- Zapowiedź w Wiadomościach: wpis nr 2 w `app/src/news/entries.ts`.

## Odpowiedź do autora (051)

- Gdy administrator zmieni status albo odpowiedź i zapisze, autor dostaje push „Odpowiedź na Twoje zgłoszenie” (w ciągu ok. 5 min, jeśli ma włączone powiadomienia) i kartę na Start.
- Karta znika po „Rozumiem”, „Zobacz” albo po wejściu w „Zgłoś błąd lub pomysł”.
- Bez powiadomienia: własne zgłoszenia administratora, powrót na „Czeka” bez odpowiedzi, odpowiedzi sprzed migracji.
- Wdrożenie na orbit: `deploy/orbit/push-feedback-reply-setup.sh`.
