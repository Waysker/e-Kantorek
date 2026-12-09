// Which announcements this member has already dismissed (migration 048).
import { useCallback, useEffect, useState } from "react";

import { supabaseAuthClient } from "../auth/supabaseAuthClient";
import { getNewsEntries, LATEST_NEWS_ID, type NewsEntry } from "./entries";

/** Newest dismissed number; null = this account has no record yet. */
async function loadSeenId(): Promise<number | null> {
  if (!supabaseAuthClient) {
    return LATEST_NEWS_ID;
  }
  const { data, error } = await supabaseAuthClient.rpc("get_news_seen");
  if (error) {
    throw error;
  }
  return typeof data === "number" ? data : null;
}

async function saveSeenId(id: number): Promise<void> {
  if (!supabaseAuthClient) {
    return;
  }
  const { error } = await supabaseAuthClient.rpc("mark_news_seen", { p_id: id });
  if (error) {
    throw error;
  }
}

/** Unseen announcements for the signed-in member, and a way to dismiss them. */
export function useNews(enabled: boolean): { unseen: NewsEntry[]; dismiss: () => void } {
  const [seenId, setSeenId] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    loadSeenId().then(
      (id) => {
        if (cancelled) {
          return;
        }
        if (id === null) {
          // A new account does not need the history: start up to date.
          setSeenId(LATEST_NEWS_ID);
          void saveSeenId(LATEST_NEWS_ID).catch(() => undefined);
          return;
        }
        setSeenId(id);
      },
      // Not knowing is better than showing the same card again and again.
      () => !cancelled && setSeenId(LATEST_NEWS_ID),
    );
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const dismiss = useCallback(() => {
    setSeenId(LATEST_NEWS_ID);
    void saveSeenId(LATEST_NEWS_ID).catch(() => undefined);
  }, []);

  const unseen =
    enabled && typeof seenId === "number" ? getNewsEntries().filter((entry) => entry.id > seenId) : [];
  return { unseen, dismiss };
}
