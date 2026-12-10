// "Nowości": announcements of new features. Add a new entry at the END with the
// next number whenever a feature members should notice ships; never renumber.
// Members see entries above the number they last dismissed (news_seen, migration
// 048) as a card on Start; the full list is in Ja → Wiadomości.
import type { AppRoute } from "../navigation/routes";
import { tr } from "../i18n";
import type { TourId } from "../tour/tours";
import { isNewsVisibleTo, type NewsRole } from "./audience";

export type NewsEntry = {
  /** Running number; the card shows entries newer than the member's last dismissed one. */
  id: number;
  /** YYYY-MM-DD. */
  date: string;
  title: string;
  body: string;
  /** Who it is for; leave out for everyone. A board-only feature is not announced to members. */
  roles?: NewsRole[];
  /** Optional guided tip ("Pokaż jak"): web only, see src/tour/tours.ts. */
  tour?: TourId;
  /** Optional button that opens the feature. */
  action?: { label: string; route: AppRoute };
};

/** The entries this member should see (their role is in `roles`, or the entry has none). */
export function getNewsEntries(role: NewsRole): NewsEntry[] {
  return allNewsEntries().filter((entry) => isNewsVisibleTo(entry.roles, role));
}

function allNewsEntries(): NewsEntry[] {
  return [
    {
      id: 1,
      date: "2026-12-09",
      title: tr("Wiadomości w aplikacji", "Messages in the app"),
      body: tr(
        "Gdy pojawi się nowa funkcja, napiszemy o niej tutaj.",
        "When a new feature arrives we will tell you about it here.",
      ),
    },
    {
      id: 2,
      date: "2026-12-09",
      title: tr("Zgłoś błąd lub pomysł", "Report a bug or an idea"),
      body: tr(
        "Coś nie działa albo brakuje Ci jakiejś funkcji? Napisz to w Ja → Zgłoś błąd lub pomysł.",
        "Something broken, or a feature you miss? Write it in Me → Report a bug or an idea.",
      ),
      tour: "feedback",
    },
    {
      id: 3,
      date: "2026-12-10",
      title: tr("Zmiany w wydarzeniach", "Changes in events"),
      body: tr(
        "Gdy organizator zmieni godziny, miejsce lub opis, dostaniesz powiadomienie, a wydarzenie będzie przez 3 dni oznaczone „Zmienione”. Powiadomienia włączysz w Ja → Powiadomienia.",
        "When the organiser changes the time, place or description you get a notification, and the event is marked “Changed” for 3 days. Turn notifications on in Me → Notifications.",
      ),
    },
  ];
}

export const LATEST_NEWS_ID = 3;
