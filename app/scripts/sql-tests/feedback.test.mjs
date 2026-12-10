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
  await db.exec(readFileSync(path.join(MIGRATIONS_DIR, "050_feedback_push.sql"), "utf8"));
  await db.exec(readFileSync(path.join(MIGRATIONS_DIR, "051_feedback_reply.sql"), "utf8"));
});

after(async () => {
  await db?.close();
});

describe("feedback (049)", () => {
  it("a member files a report and sees only their own", async () => {
    await rpc(ANNA, "select public.submit_feedback('Nie działa przycisk Zapisz', 'profile', 'Mozilla Android')");
    await rpc(ADMIN, "select public.submit_feedback('Dodajcie ciemny motyw')");
    const mine = (await rpc(ANNA, "select public.my_feedback() as r")).r;
    assert.equal(mine.length, 1);
    assert.equal(mine[0].status, "new");
  });

  it("rejects too short text", async () => {
    await assert.rejects(rpc(ANNA, "select public.submit_feedback('abc')"), /body_too_short/);
  });

  it("limits to 10 reports an hour", async () => {
    for (let i = 0; i < 9; i += 1) {
      await rpc(ANNA, "select public.submit_feedback($1)", [`Pomysł numer ${i}`]);
    }
    await assert.rejects(rpc(ANNA, "select public.submit_feedback('Jedenasty pomysł')"), /too_many/);
  });

  it("only admins read all reports and set status", async () => {
    await assert.rejects(rpc(ANNA, "select public.admin_feedback_list()"), /admin_only/);
    const all = (await rpc(ADMIN, "select public.admin_feedback_list() as r")).r;
    assert.ok(all.length >= 10);
    assert.equal(all[0].status, "new");
    assert.ok(all.some((r) => r.author === "Anna Raczkowska" && r.context === "profile"));

    await assert.rejects(rpc(ANNA, "select public.admin_set_feedback($1, 'done')", [all[0].id]), /admin_only/);
    const bug = all.find((r) => r.author === "Anna Raczkowska");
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

describe("feedback push (050)", () => {
  it("claims each fresh report once, and only service_role may", async () => {
    await assert.rejects(as("authenticated", ADMIN, "select * from public.claim_feedback_for_push()"), /permission denied/);
    const first = (await as("service_role", null, "select * from public.claim_feedback_for_push()")).rows;
    assert.ok(first.length >= 1);
    assert.ok(first.every((row) => row.fresh === true));
    assert.ok(first.some((row) => row.author_name === "Anna Raczkowska"));
    const second = (await as("service_role", null, "select * from public.claim_feedback_for_push()")).rows;
    assert.equal(second.length, 0);
  });

  it("marks a report older than a day without calling it fresh", async () => {
    await db.query(
      "insert into public.feedback_reports (author_id, body, created_at) values ($1, 'Stare zgłoszenie z przerwy', now() - interval '3 days')",
      [ANNA],
    );
    const rows = (await as("service_role", null, "select * from public.claim_feedback_for_push()")).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].fresh, false);
  });
});

describe("feedback replies (051)", () => {
  const claim = async () =>
    (await as("service_role", null, "select * from public.claim_feedback_replies_for_push()")).rows;
  const mine = async (uid) => (await rpc(uid, "select public.my_feedback() as r")).r;
  const answer = (id, status, note) =>
    rpc(ADMIN, "select public.admin_set_feedback($1, $2, $3)", [id, status, note]);

  it("announces a changed answer once, and again only after another change", async () => {
    await claim();
    const report = (await mine(ANNA)).find((row) => row.status === "new");
    assert.equal(report.unseenReply, false);

    await answer(report.id, "planned", "Zrobimy w styczniu");
    assert.equal((await mine(ANNA)).find((row) => row.id === report.id).unseenReply, true);
    const first = await claim();
    assert.deepEqual(first.map((row) => [row.id, row.status, row.fresh]), [[report.id, "planned", true]]);

    await answer(report.id, "planned", "Zrobimy w styczniu");
    assert.equal((await claim()).length, 0);
    await answer(report.id, "done", "Zrobimy w styczniu");
    assert.equal((await claim()).length, 1);
  });

  it("stops once the author has seen it", async () => {
    await rpc(ANNA, "select public.mark_feedback_replies_seen()");
    assert.ok((await mine(ANNA)).every((row) => row.unseenReply === false));
  });

  it("does not announce an admin's answer to their own report", async () => {
    const own = (await mine(ADMIN))[0];
    await answer(own.id, "done", "Zrobione");
    assert.equal((await claim()).length, 0);
    assert.equal((await mine(ADMIN))[0].unseenReply, false);
  });

  it("only service_role claims", async () => {
    await assert.rejects(as("authenticated", ADMIN, "select * from public.claim_feedback_replies_for_push()"), /permission denied/);
  });
});
