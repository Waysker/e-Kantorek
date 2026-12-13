// Runs migration 053 on PGlite, with stand-ins that have the signatures of the
// real functions and Supabase's default privileges (EXECUTE granted to anon and
// authenticated by name, which `revoke ... from public` does not remove).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";

const MIGRATION = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../supabase/migrations/053_revoke_internal_rpc.sql",
  ),
  "utf8",
);

const INTERNAL = [
  "schedule_sheet_to_supabase_sync(text, text, text, text)",
  "unschedule_sheet_to_supabase_sync(text)",
  "schedule_attendance_write_sheet_first_worker(text, text, text, text)",
  "unschedule_attendance_write_sheet_first_worker(text)",
  "claim_attendance_change_queue_items(integer)",
  "enqueue_attendance_change_batch(text, uuid, text, text, text, text, text, jsonb)",
];
const SIGNED_IN = [
  "admin_set_profile_role(uuid, text)",
  "send_event_attendance_reminders(text, text, text[])",
  "send_event_attendance_reminders_detailed(text, text, text[])",
];

let db;

async function mayExecute(role, signature) {
  const result = await db.query("select has_function_privilege($1, $2, 'execute') as ok", [
    role,
    `public.${signature}`,
  ]);
  return result.rows[0].ok;
}

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  `);
  for (const signature of [...INTERNAL, ...SIGNED_IN]) {
    await db.exec(
      `create function public.${signature} returns void language sql security definer as 'select';`,
    );
  }
  await db.exec(MIGRATION);
});

after(async () => {
  await db?.close();
});

describe("internal functions (053)", () => {
  it("leaves the scheduler and queue helpers to service_role only", async () => {
    for (const signature of INTERNAL) {
      assert.equal(await mayExecute("anon", signature), false, signature);
      assert.equal(await mayExecute("authenticated", signature), false, signature);
      assert.equal(await mayExecute("service_role", signature), true, signature);
    }
  });

  it("keeps the role-checking functions for signed-in accounts only", async () => {
    for (const signature of SIGNED_IN) {
      assert.equal(await mayExecute("anon", signature), false, signature);
      assert.equal(await mayExecute("authenticated", signature), true, signature);
    }
  });
});
