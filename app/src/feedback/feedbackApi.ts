// Ja → "Zgłoś błąd lub pomysł" and Zarząd → Zgłoszenia (migration 048).
import { Platform } from "react-native";

import { supabaseAuthClient } from "../auth/supabaseAuthClient";

export type FeedbackStatus = "new" | "planned" | "done" | "declined";

export type MyFeedback = {
  id: string;
  body: string;
  status: FeedbackStatus;
  note: string | null;
  createdAt: string;
  /** An answer the author has not seen yet (migration 051). */
  unseenReply?: boolean;
};

export type InboxFeedback = MyFeedback & {
  author: string;
  context: string | null;
  userAgent: string | null;
};

function client() {
  if (!supabaseAuthClient) {
    throw new Error("no_client");
  }
  return supabaseAuthClient;
}

export async function submitFeedback(body: string, context: string): Promise<void> {
  const userAgent =
    Platform.OS === "web" && typeof navigator !== "undefined" ? navigator.userAgent : Platform.OS;
  const { error } = await client().rpc("submit_feedback", {
    p_body: body,
    p_context: context,
    p_user_agent: userAgent,
  });
  if (error) {
    throw error;
  }
}

export async function loadMyFeedback(): Promise<MyFeedback[]> {
  const { data, error } = await client().rpc("my_feedback");
  if (error) {
    throw error;
  }
  return (data ?? []) as MyFeedback[];
}

export async function loadFeedbackInbox(): Promise<InboxFeedback[]> {
  const { data, error } = await client().rpc("admin_feedback_list");
  if (error) {
    throw error;
  }
  return (data ?? []) as InboxFeedback[];
}

export async function setFeedbackStatus(id: string, status: FeedbackStatus, note: string): Promise<void> {
  const { error } = await client().rpc("admin_set_feedback", { p_id: id, p_status: status, p_note: note });
  if (error) {
    throw error;
  }
}

export async function markFeedbackRepliesSeen(): Promise<void> {
  const { error } = await client().rpc("mark_feedback_replies_seen");
  if (error) {
    throw error;
  }
}
