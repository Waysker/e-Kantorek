// Guided tips ("Pokaż jak", Partytura → components/Coachmark): a few steps,
// each pointing at a real element of the screen. A step finds its element by
// `nativeID` (the DOM id on web); tapping the element or "Dalej" runs `then`
// (go to the screen the next step is on) and moves on.
import type { AppRoute } from "../navigation/routes";
import { tr } from "../i18n";

export type TourId = "feedback";

export type TourStep = {
  /** nativeID of the element the step points at. */
  targetId: string;
  title: string;
  body: string;
  /** Where the member ends up after this step: replace the screen, or open one on top. */
  then?: { kind: "reset" | "push"; route: AppRoute };
};

export function getTour(id: TourId): TourStep[] {
  if (id === "feedback") {
    return [
      {
        targetId: "tour-tab-profile",
        title: tr("Wejdź w „Ja”", "Open “Me”"),
        body: tr("Tu są Twoje ustawienia, powiadomienia i zgłoszenia.", "Your settings, notifications and reports are here."),
        then: { kind: "reset", route: { name: "profile" } },
      },
      {
        targetId: "tour-feedback-row",
        title: tr("Otwórz „Zgłoś błąd lub pomysł”", "Open “Report a bug or an idea”"),
        body: tr("Znajdziesz to zaraz pod Wiadomościami.", "It is right below Messages."),
        then: { kind: "push", route: { name: "feedback" } },
      },
      {
        targetId: "tour-feedback-field",
        title: tr("Napisz, co się dzieje", "Tell us what is going on"),
        body: tr("Wystarczy kilka zdań. Gdy skończysz, dotknij „Wyślij”.", "A few sentences are enough. When done, tap “Send”."),
      },
    ];
  }
  return [];
}
