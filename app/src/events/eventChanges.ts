// Events edited in the last 3 days (migration 052), for the "Zmienione" tag and
// the highlighted lines (Partytura → Patterns → Notifications). Loaded once per
// app start; any failure just means nothing is marked.
import { useEffect, useSyncExternalStore } from "react";

import { supabaseAuthClient } from "../auth/supabaseAuthClient";

/** Event id → the description before the change. */
type Changes = ReadonlyMap<string, string>;

let changes: Changes = new Map();
let loading = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function load() {
  const client = supabaseAuthClient;
  if (!client || loading) {
    return;
  }
  loading = true;
  const { data, error } = await client.rpc("recent_event_changes");
  if (error) {
    // Signed out or not deployed yet: try again on the next screen.
    loading = false;
    return;
  }
  const rows = (data ?? []) as Array<{ event_id: string; previous_description: string | null }>;
  changes = new Map(rows.map((row) => [row.event_id, row.previous_description ?? ""]));
  listeners.forEach((listener) => listener());
}

/** The previous description of a recently changed event; undefined if unchanged. */
export function useEventChange(eventId: string): string | undefined {
  useEffect(() => {
    void load().catch(() => {
      loading = false;
    });
  }, []);
  const current = useSyncExternalStore(subscribe, () => changes);
  return current.get(eventId);
}

const normalizeLine = (line: string) => line.replace(/\s+/g, " ").trim();

/** The description's lines, with the ones the change added marked. */
export function markChangedLines(description: string, previous: string | undefined) {
  const before = previous === undefined ? null : new Set(previous.split("\n"));
  return description.split("\n").map((text) => {
    const line = normalizeLine(text);
    return { text, changed: Boolean(before && line && !before.has(line)) };
  });
}
