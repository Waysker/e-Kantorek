import { supabaseAuthClient } from "./supabaseAuthClient";

// Accounts that are not in: waiting for the board or without access.
export type AccountRequest = {
  profileId: string;
  fullName: string;
  instrument: string | null;
  email: string | null;
  createdAt: string | null;
  status: "pending" | "blocked";
};

function text(value: unknown): string {
  return String(value ?? "").trim();
}

export async function loadAccountRequests(): Promise<AccountRequest[]> {
  if (!supabaseAuthClient) {
    return [];
  }
  const { data, error } = await supabaseAuthClient.rpc("list_account_requests");
  if (error) {
    // Database without migration 055: nobody waits.
    if (error.code === "PGRST202") {
      return [];
    }
    throw error;
  }
  return (Array.isArray(data) ? data : []).map((value): AccountRequest => {
    const row = value as Record<string, unknown>;
    return {
      profileId: text(row.profile_id),
      fullName: text(row.full_name),
      instrument: text(row.instrument) || null,
      email: text(row.email) || null,
      createdAt: text(row.created_at) || null,
      status: row.access_status === "blocked" ? "blocked" : "pending",
    };
  });
}

/** Returns the error, or null when saved. */
export async function setAccountAccess(profileId: string, status: "approved" | "blocked") {
  if (!supabaseAuthClient) {
    return new Error("auth_not_configured");
  }
  const { error } = await supabaseAuthClient.rpc("board_set_account_access", {
    p_profile_id: profileId,
    p_status: status,
  });
  if (error) {
    console.warn("[account-access] save", error);
  }
  return error;
}
