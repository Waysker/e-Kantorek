// Runs migrations 035–039 and 041–045 on PGlite: long polls from Facebook and
// the queue of old posts to open.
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

const ANNA = "00000000-0000-0000-0000-0000000000a1";
const BOARD = "00000000-0000-0000-0000-0000000000c3";
const OLA = "00000000-0000-0000-0000-0000000000d1";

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

const service = async (sql, params) => (await as("service_role", null, sql, params)).rows;
const sync = async (payload) =>
  (await service("select public.sync_facebook_post($1::jsonb) as r", [JSON.stringify(payload)]))[0].r;
const post = async (uid, id) =>
  (await as("authenticated", uid, "select public.get_feed_post($1) as p", [id])).rows[0].p.post;
before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email_confirmed_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    insert into auth.users values ('${ANNA}'), ('${BOARD}'), ('${OLA}');
    create table public.profiles (id uuid primary key, full_name text, role text);
    insert into public.profiles values
      ('${ANNA}', 'Anna Raczkowska', 'member'),
      ('${BOARD}', 'Paulina Bochaczyk', 'board'),
      ('${OLA}', 'Ola Kowalska', 'member');
  `);
  for (const name of [
    "001_forum_snapshot_cache.sql",
    "034_push_notifications.sql",
    "035_feed.sql",
    "037_feed_facebook_import.sql",
    "038_feed_link_accounts.sql",
    "039_profile_avatars.sql",
    "041_feed_facebook_sync.sql",
    "042_feed_facebook_name_links.sql",
    "043_feed_facebook_likes_avatars.sql",
    "044_feed_search_poll_voters.sql",
    "045_feed_facebook_history.sql",
  ]) {
    await db.exec(migration(name));
  }
});

after(async () => {
  await db?.close();
});

const queue = async (limit) =>
  (await service("select public.facebook_backfill_queue($1) as q", [limit]))[0].q;
const old = (externalId, extra = {}) => ({
  externalId,
  externalUrl: `https://www.facebook.com/groups/1/posts/${externalId}/`,
  authorName: "Daria Makarska",
  createdAt: "2018-03-01T10:00:00Z",
  body: `Stary wpis ${externalId}`,
  likeCount: 2,
  comments: [],
  ...extra,
});

describe("facebook history (045)", () => {
  it("copies polls with many options, long labels cut", async () => {
    const options = Array.from({ length: 34 }, (_, i) => ({ label: `Utwór ${i + 1}`, votes: i }));
    options[0].label = "x".repeat(250);
    const { id } = await sync(old("7001", { body: "Repertuar", poll: { question: "Co gramy?", multiple: true, options } }));
    const detail = await post(OLA, id);
    assert.equal(detail.poll.options.length, 34);
    assert.equal(detail.poll.options[0].label.length, 200);
    await assert.rejects(
      sync(old("7009", { poll: { question: "?", multiple: false, options: Array.from({ length: 101 }, (_, i) => ({ label: `${i}`, votes: 0 })) } })),
      /poll_needs_2_to_100_options/,
    );
  });

  it("queues posts never read, with what is needed to send them again", async () => {
    await sync(old("7002", { createdAt: "2019-03-01T10:00:00Z" }));
    await sync(old("7003", { createdAt: new Date().toISOString() }));
    await sync(old("7004"));
    await service("select public.sync_facebook_reactions('7004', 0, '[]'::jsonb)");

    const rows = await queue(10);
    assert.deepEqual(rows.map((r) => r.externalId), ["7002", "7001"], "newest first, not the fresh or the read one");
    assert.equal(rows[1].poll.options.length, 34);
    assert.equal(rows[0].poll, null);
    assert.equal((await queue(1)).length, 1);

    // The row goes back to sync_facebook_post as it is, plus comments.
    const result = await sync({ ...rows[1], comments: [{ externalId: "7001_1", authorName: "Kasia Rech", body: "Abba!", createdAt: "2018-03-02T10:00:00Z" }] });
    assert.equal(result.status, "updated");
    assert.equal(result.newComments, 1);

    // A poll stays queued until its voters are read too.
    await service("select public.sync_facebook_reactions('7001', 2, '[]'::jsonb)");
    assert.deepEqual((await queue(10)).map((r) => r.externalId), ["7002", "7001"]);
    await service("select public.sync_facebook_poll_voters('7001', 561, '[]'::jsonb)");
    assert.deepEqual((await queue(10)).map((r) => r.externalId), ["7002"]);
  });

  it("gives up after three tries and is for service_role only", async () => {
    await sync(old("7005", { createdAt: "2017-01-01T10:00:00Z" }));
    await service("select public.facebook_backfill_started('7002')");
    assert.deepEqual((await queue(10)).map((r) => r.externalId), ["7005", "7002"], "tried ones go last");
    await service("select public.facebook_backfill_started('7002')");
    await service("select public.facebook_backfill_started('7002')");
    assert.deepEqual((await queue(10)).map((r) => r.externalId), ["7005"]);
    await assert.rejects(as("authenticated", BOARD, "select public.facebook_backfill_queue(1)"), /permission denied/);
    await assert.rejects(as("authenticated", BOARD, "select public.facebook_backfill_started('7005')"), /permission denied/);
  });
});
