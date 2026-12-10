// Unseen answers to the member's own reports (card on Start). Reloaded on every
// screen change; opening "Zgłoś błąd lub pomysł" counts as seeing them.
import { useCallback, useEffect, useState } from "react";

import { loadMyFeedback, markFeedbackRepliesSeen, type MyFeedback } from "./feedbackApi";

export function useFeedbackReplies(userId: string | null, routeName: string) {
  const [replies, setReplies] = useState<MyFeedback[]>([]);

  const dismiss = useCallback(() => {
    setReplies([]);
    void markFeedbackRepliesSeen().catch((error) => console.warn("[feedback] seen", error));
  }, []);

  useEffect(() => {
    if (!userId) {
      setReplies([]);
      return;
    }
    if (routeName === "feedback") {
      dismiss();
      return;
    }
    let cancelled = false;
    loadMyFeedback().then(
      (rows) => {
        if (!cancelled) {
          setReplies(rows.filter((row) => row.unseenReply));
        }
      },
      (error) => console.warn("[feedback] replies", error),
    );
    return () => {
      cancelled = true;
    };
  }, [userId, routeName, dismiss]);

  return { replies, dismiss };
}
