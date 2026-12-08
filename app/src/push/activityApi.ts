// What members looked at, for the admin's Zarząd → Powiadomienia (migration
// 046). Recording is a statistic: failures are ignored and nothing waits for it.
import { supabaseAuthClient } from "../auth/supabaseAuthClient";

export type ActivityKind = "post" | "event";
/** seen: on screen in the feed; open: its own screen; push: from a notification. */
export type ActivityAction = "seen" | "open" | "push";

export function recordActivity(kind: ActivityKind, ids: string[], action: ActivityAction): void {
  if (!supabaseAuthClient || ids.length === 0) {
    return;
  }
  void supabaseAuthClient.rpc("record_activity", { p_kind: kind, p_ref_ids: ids, p_action: action }).then(
    () => undefined,
    () => undefined,
  );
}

export type PushOverview = {
  people: Array<{ name: string; devices: string[] }>;
  items: Array<{
    kind: ActivityKind;
    refId: string;
    title: string | null;
    text: string | null;
    at: string;
    sent: string[];
    fromPush: string[];
    opened: string[];
    seen: string[];
  }>;
};

export async function loadPushOverview(): Promise<PushOverview> {
  if (!supabaseAuthClient) {
    throw new Error("no_client");
  }
  const { data, error } = await supabaseAuthClient.rpc("admin_push_overview");
  if (error) {
    throw error;
  }
  return data as PushOverview;
}
