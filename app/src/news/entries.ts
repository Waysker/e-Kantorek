// "Nowości": announcements of new features. Add a new entry at the END with the
// next number whenever a feature members should notice ships; never renumber.
// Members see entries above the number they last dismissed (news_seen, migration
// 048) as a card on Start; the full list is in Ja → Wiadomości.
import type { AppRoute } from "../navigation/routes";
import { tr } from "../i18n";

/** A picture or short clip showing the feature: a file in app/public/news/. */
export type NewsMedia = {
  kind: "image" | "video";
  /** "/news/<file>": GIF, PNG, WebP for an image; WebM or MP4 (no sound needed) for a video. */
  src: string;
  /** What it shows, for screen readers. */
  alt: string;
  /** Real size, so the page does not jump while it loads. */
  width?: number;
  height?: number;
  /** Still image shown before a video starts. */
  poster?: string;
};

export type NewsEntry = {
  /** Running number; the card shows entries newer than the member's last dismissed one. */
  id: number;
  /** YYYY-MM-DD. */
  date: string;
  title: string;
  body: string;
  /** Optional picture or clip showing the feature. */
  media?: NewsMedia;
  /** Optional button that opens the feature. */
  action?: { label: string; route: AppRoute };
};

export function getNewsEntries(): NewsEntry[] {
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
  ];
}

export const LATEST_NEWS_ID = 1;
