// Runs migration 048 on PGlite: the "last announcement seen" marker only moves forward.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations");
const ANNA = "00000000-0000-0000-0000-0000000000a1";
const NEWBIE = "00000000-0000-0000-0000-0000000000e1";

let db;

async function rpc(uid, sql, params = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('test.uid', $1, false)", [uid]);
  try {
    return (await db.query(sql, params)).rows[0];
  } finally {
    await db.exec("reset role");
  }
}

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
    insert into public.profiles values ('${ANNA}', 'Anna Raczkowska', 'member');
  `);
  await db.exec(readFileSync(path.join(MIGRATIONS_DIR, "048_news_seen.sql"), "utf8"));
  await db.exec(`insert into public.profiles values ('${NEWBIE}', 'Nowy Członek', 'member')`);
});

after(async () => {
  await db?.close();
});

describe("news seen (048)", () => {
  it("existing accounts start at 0, later accounts have no record", async () => {
    assert.equal((await rpc(ANNA, "select public.get_news_seen() as s")).s, 0);
    assert.equal((await rpc(NEWBIE, "select public.get_news_seen() as s")).s, null);
  });

  it("only moves forward", async () => {
    await rpc(ANNA, "select public.mark_news_seen(3)");
    await rpc(ANNA, "select public.mark_news_seen(1)");
    assert.equal((await rpc(ANNA, "select public.get_news_seen() as s")).s, 3);
    await rpc(NEWBIE, "select public.mark_news_seen(3)");
    assert.equal((await rpc(NEWBIE, "select public.get_news_seen() as s")).s, 3);
  });
});
