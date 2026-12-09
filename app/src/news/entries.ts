// "Nowości": announcements of new features. Add a new entry at the END with the
// next number whenever a feature members should notice ships; never renumber.
// Members see entries above the number they last dismissed (news_seen, migration
// 048) as a card on Start; the full list is in Ja → Nowości.
import type { AppRoute } from "../navigation/routes";
import { tr } from "../i18n";

export type NewsEntry = {
  /** Running number; the card shows entries newer than the member's last dismissed one. */
  id: number;
  /** YYYY-MM-DD. */
  date: string;
  title: string;
  body: string;
  /** Optional button that opens the feature. */
  action?: { label: string; route: AppRoute };
};

export function getNewsEntries(): NewsEntry[] {
  return [
    {
      id: 1,
      date: "2026-12-09",
      title: tr("Nowości w aplikacji", "What is new"),
      body: tr(
        "Gdy pojawi się nowa funkcja, napiszemy o niej tutaj, na Start. Starsze nowości znajdziesz w Ja → Nowości.",
        "When a new feature arrives we will tell you here, on Start. Older news is in Me → What is new.",
      ),
    },
  ];
}

export const LATEST_NEWS_ID = 1;
