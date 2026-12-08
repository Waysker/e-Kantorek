// Runs migrations 010 and 047 on PGlite: only board/admin change exclusions,
// everyone signed in reads them, and each real change is journalled once.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../supabase/migrations",
);
const migration = (name) => readFileSync(path.join(MIGRATIONS_DIR, name), "utf8");

const BOARD = "00000000-0000-0000-0000-000000000001";
const MEMBER = "00000000-0000-0000-0000-000000000002";
const SET = "select public.set_attendance_exclusion('evt-1', 'm1', $1)";

let db;

async function as(uid, sql, params = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('test.uid', $1, false)", [uid ?? ""]);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec("reset role");
  }
}

const journal = async () =>
  (await db.query("select action from change_journal order by id")).rows.map((row) => row.action);

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls; -- as in Supabase
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table public.profiles (id uuid primary key, full_name text, role text);
  `);
  await db.exec(migration("010_attendance_sync_foundation.sql").replace(/create extension[^;]*;/i, ""));
  await db.exec(migration("047_attendance_exclusions.sql"));
  await db.exec(`
    insert into profiles values ('${BOARD}', 'Zarząd', 'board'), ('${MEMBER}', 'Członek', 'member');
    insert into members (member_id, first_name, last_name, full_name, instrument) values ('m1', 'Anna', 'Kowalska', 'Anna Kowalska', 'Flet');
    insert into events (event_id, title, event_date) values ('evt-1', 'Barbórka', '2026-12-04');
  `);
});

after(async () => {
  await db?.close();
});

describe("set_attendance_exclusion", () => {
  it("refuses callers outside board/admin and direct writes", async () => {
    await assert.rejects(as(MEMBER, SET, [true]), /Only board or admin/);
    await assert.rejects(as(null, SET, [true]), /Unauthorized/);
    await assert.rejects(
      as(BOARD, "insert into attendance_exclusions (member_id, event_id) values ('m1', 'evt-1')"),
      /permission denied/,
    );
  });

  it("adds once, is readable by members, and removes", async () => {
    await as(BOARD, SET, [true]);
    await as(BOARD, SET, [true]);
    assert.equal((await as(MEMBER, "select * from attendance_exclusions")).rows.length, 1);

    await as(BOARD, SET, [false]);
    await as(BOARD, SET, [false]);
    assert.equal((await as(MEMBER, "select * from attendance_exclusions")).rows.length, 0);
    assert.deepEqual(await journal(), ["attendance_exclusion_added", "attendance_exclusion_removed"]);
  });
});
