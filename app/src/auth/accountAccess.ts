import { useCallback, useEffect, useState } from "react";

import { supabaseAuthClient } from "./supabaseAuthClient";

// Whether the board let the signed-in account in (docs/ops/account-approval.md).
// The database enforces it; this only decides which screen to show.
export type AccountAccess = "checking" | "approved" | "pending" | "blocked" | "error";

export function useAccountAccess(userId: string | null) {
  const [result, setResult] = useState<{ userId: string; access: AccountAccess } | null>(null);
  const [isChecking, setIsChecking] = useState(false);

  const check = useCallback(async (id: string) => {
    if (!supabaseAuthClient) {
      return;
    }
    setIsChecking(true);
    const { data, error } = await supabaseAuthClient.rpc("my_account_access");
    setIsChecking(false);
    let access: AccountAccess;
    if (error) {
      console.warn("[account-access]", error);
      // Database without migration 055: everyone is in, as before.
      access = error.code === "PGRST202" ? "approved" : "error";
    } else {
      access = data === "approved" || data === "blocked" ? data : "pending";
    }
    setResult({ userId: id, access });
  }, []);

  useEffect(() => {
    if (userId) {
      void check(userId);
    } else {
      setResult(null);
    }
  }, [userId, check]);

  const access: AccountAccess = result && result.userId === userId ? result.access : "checking";

  return {
    access,
    isChecking,
    refresh: () => {
      if (userId) {
        void check(userId);
      }
    },
  };
}
