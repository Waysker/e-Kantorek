// Runs migration 049 on PGlite: reports from members, seen by admins only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations");
const ANNA = "00000000-0000-0000-0000-0000000000a1";
const ADMIN = "00000000-0000-0000-0000-0000000000c3";

let db;

async function as(role, uid, sql, params = []) {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('test.uid', $1, false)", [uid ?? ""]);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec("reset role");
  }
}
const rpc = async (uid, sql, params) => (await as("authenticated", uid, sql, params)).rows[0];

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    create table public.profiles (id uuid primary key, full_name text, role text);
    insert into public.profiles values
      ('${ANNA}', 'Anna Raczkowska', 'member'),
      ('${ADMIN}', 'Admin Testowy', 'admin');
  `);
  await db.exec(readFileSync(path.join(MIGRATIONS_DIR, "049_feedback.sql"), "utf8"));
});

after(async () => {
  await db?.close();
});

describe("feedback (049)", () => {
  it("a member files a report and sees only their own", async () => {
    await rpc(ANNA, "select public.submit_feedback('bug', 'Nie działa przycisk Zapisz', 'profile', 'Mozilla Android')");
    await rpc(ADMIN, "select public.submit_feedback('idea', 'Dodajcie ciemny motyw')");
    const mine = (await rpc(ANNA, "select public.my_feedback() as r")).r;
    assert.equal(mine.length, 1);
    assert.equal(mine[0].kind, "bug");
    assert.equal(mine[0].status, "new");
  });

  it("rejects too short text and unknown kinds", async () => {
    await assert.rejects(rpc(ANNA, "select public.submit_feedback('bug', 'abc')"), /body_too_short/);
    await assert.rejects(rpc(ANNA, "select public.submit_feedback('spam', 'dłuższy tekst')"), /invalid_kind/);
  });

  it("limits to 10 reports an hour", async () => {
    for (let i = 0; i < 9; i += 1) {
      await rpc(ANNA, "select public.submit_feedback('idea', $1)", [`Pomysł numer ${i}`]);
    }
    await assert.rejects(rpc(ANNA, "select public.submit_feedback('idea', 'Jedenasty pomysł')"), /too_many/);
  });

  it("only admins read all reports and set status", async () => {
    await assert.rejects(rpc(ANNA, "select public.admin_feedback_list()"), /admin_only/);
    const all = (await rpc(ADMIN, "select public.admin_feedback_list() as r")).r;
    assert.ok(all.length >= 10);
    assert.equal(all[0].status, "new");
    assert.ok(all.some((r) => r.author === "Anna Raczkowska" && r.context === "profile"));

    await assert.rejects(rpc(ANNA, "select public.admin_set_feedback($1, 'done')", [all[0].id]), /admin_only/);
    const bug = all.find((r) => r.kind === "bug");
    await rpc(ADMIN, "select public.admin_set_feedback($1, 'done', 'Poprawione we wtorek')", [bug.id]);
    const mine = (await rpc(ANNA, "select public.my_feedback() as r")).r;
    const updated = mine.find((r) => r.id === bug.id);
    assert.equal(updated.status, "done");
    assert.equal(updated.note, "Poprawione we wtorek");
  });

  it("members cannot read the table directly", async () => {
    await assert.rejects(as("authenticated", ANNA, "select * from public.feedback_reports"), /permission denied/);
  });
});
