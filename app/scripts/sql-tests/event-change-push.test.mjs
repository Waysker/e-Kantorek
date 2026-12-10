// Runs migrations 034 and 052 on PGlite: an edit of an event is claimed once,
// with the previous content; the first sight only stores it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations");
const migration = (name) => readFileSync(path.join(MIGRATIONS_DIR, name), "utf8");

let db;

const claim = async (events) =>
  (await db.query("select * from public.claim_event_changes($1::jsonb)", [JSON.stringify(events)])).rows;

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  `);
  await db.exec(migration("001_forum_snapshot_cache.sql"));
  await db.exec(migration("034_push_notifications.sql"));
  await db.exec(migration("052_event_change_push.sql"));
  await db.exec("insert into push_forum_events_seen (event_id) values ('forum-event-1')");
});

after(async () => {
  await db?.close();
});

describe("event change claims (052)", () => {
  const event = { id: "forum-event-1", title: "Koncert", venue: "Sala", description: "18:00 zbiórka" };

  it("stores the first sight without announcing it", async () => {
    assert.deepEqual(await claim([event]), []);
    assert.deepEqual(await claim([event]), []);
  });

  it("returns the previous content of an edit, once", async () => {
    const edited = { ...event, description: "18:00 zbiórka\nBędą bloczki" };
    assert.deepEqual(await claim([edited]), [
      { event_id: "forum-event-1", previous: { title: "Koncert", venue: "Sala", description: "18:00 zbiórka" } },
    ]);
    assert.deepEqual(await claim([edited]), []);
  });

  it("lists the edit for the app, compared with the text before it", async () => {
    await claim([{ ...event, description: "18:00 zbiórka\nBędą bloczki\nI piwo" }]);
    const { rows } = await db.query("select * from public.recent_event_changes()");
    assert.deepEqual(rows, [{ event_id: "forum-event-1", previous_description: "18:00 zbiórka" }]);
    await db.exec("update push_forum_events_seen set changed_notified_at = now() - interval '4 days'");
    assert.deepEqual((await db.query("select * from public.recent_event_changes()")).rows, []);
  });

  it("ignores events the notifier has not seen", async () => {
    assert.deepEqual(await claim([{ ...event, id: "forum-event-2" }]), []);
  });
});
