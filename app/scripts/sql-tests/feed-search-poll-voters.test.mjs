// Runs migrations 035–039 and 041–044 on PGlite: who voted for what in a poll
// copied from Facebook, and searching Kantorek.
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
const voters = async (uid, id, optionId) =>
  (await as("authenticated", uid, "select full_name from public.feed_people($1, $2)", [id, optionId])).rows
    .map((r) => r.full_name)
    .sort();
const search = async (uid, query) =>
  (await as("authenticated", uid, "select public.search_feed($1) as r", [query])).rows[0].r.map((p) => p.body);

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
  ]) {
    await db.exec(migration(name));
  }
});

after(async () => {
  await db?.close();
});

describe("facebook poll voters (044)", () => {
  let id;
  let options;

  it("lists who voted for each option once read, with account names", async () => {
    id = (await sync({
      externalId: "6001",
      authorName: "Daria Makarska",
      createdAt: new Date(Date.now() - 3600_000).toISOString(),
      body: "",
      likeCount: 0,
      comments: [],
      poll: { question: "Próba 5 stycznia", multiple: false, options: [{ label: "Będę", votes: 2 }, { label: "Nie będzie mnie", votes: 1 }] },
    })).id;
    await db.query(
      `insert into public.feed_facebook_name_links (name_key, facebook_name, profile_id) values ('ania raczkowska', 'Ania Raczkowska', '${ANNA}')`,
    );
    let detail = await post(OLA, id);
    assert.equal(detail.poll.votersListed, false);
    options = Object.fromEntries(detail.poll.options.map((o) => [o.label, o.id]));

    const state0 = await service("select * from public.facebook_poll_state(array['6001'])");
    assert.equal(state0[0].poll_voters_synced_at, null);

    const stored = (await service("select public.sync_facebook_poll_voters('6001', 3, $1::jsonb) as n", [JSON.stringify([
      { label: "Będę", voters: [{ id: "101", name: "Ania Raczkowska" }, { id: "103", name: "Kasia Rech" }, { id: "x", name: "bez id" }] },
      { label: "Nie będzie mnie", voters: [{ id: "104", name: "Tomasz Smołka" }] },
      { label: "Nie ma takiej", voters: [{ id: "105", name: "Ktoś" }] },
    ])]))[0].n;
    assert.equal(stored, 3);
    detail = await post(OLA, id);
    assert.equal(detail.poll.votersListed, true);
    assert.deepEqual(await voters(OLA, id, options["Będę"]), ["Anna Raczkowska", "Kasia Rech"]);
    assert.deepEqual(await voters(OLA, id, options["Nie będzie mnie"]), ["Tomasz Smołka"]);
    // Not who liked the post.
    assert.deepEqual(await voters(OLA, id, null), []);

    const state = await service("select * from public.facebook_poll_state(array['6001'])");
    assert.equal(state[0].poll_voters_synced_count, 3);
  });

  it("replaces the list on the next read, keeps voters through a post update, service_role only", async () => {
    await service("select public.sync_facebook_poll_voters('6001', 1, $1::jsonb)", [JSON.stringify([
      { label: "Nie będzie mnie", voters: [{ id: "104", name: "Tomasz Smołka" }] },
    ])]);
    assert.deepEqual(await voters(OLA, id, options["Będę"]), []);
    await sync({
      externalId: "6001",
      authorName: "Daria Makarska",
      createdAt: new Date(Date.now() - 3600_000).toISOString(),
      body: "",
      likeCount: 0,
      comments: [],
      poll: { question: "Próba 5 stycznia", multiple: false, options: [{ label: "Będę", votes: 2 }, { label: "Nie będzie mnie", votes: 2 }] },
    });
    assert.deepEqual(await voters(OLA, id, options["Nie będzie mnie"]), ["Tomasz Smołka"]);
    await assert.rejects(
      as("authenticated", BOARD, "select public.sync_facebook_poll_voters('6001', 1, '[]'::jsonb)"),
      /permission denied/,
    );
    await assert.rejects(service("select public.sync_facebook_poll_voters('nope', 1, '[]'::jsonb)"), /unknown_post/);
  });

  it("app polls always list voters", async () => {
    const appPost = (await as("authenticated", ANNA,
      "select public.create_feed_post('Ankieta w aplikacji', $1::jsonb) as id",
      [JSON.stringify({ question: "Pizza?", multiple: false, options: ["Tak", "Nie"] })])).rows[0].id;
    assert.equal((await post(OLA, appPost)).poll.votersListed, true);
  });
});

describe("search (044)", () => {
  before(async () => {
    await sync({
      externalId: "6002",
      authorName: "Wojciech Stańczak",
      createdAt: new Date(Date.now() - 7200_000).toISOString(),
      body: "Wigilia orkiestry w piątek, przynieście kubki",
      likeCount: 0,
      comments: [{ externalId: "6002_1", authorName: "Kasia Rech", body: "Biorę grzaniec", createdAt: new Date().toISOString() }],
    });
  });

  it("matches every word in text, comments, polls and names, ignoring case and diacritics", async () => {
    assert.deepEqual(await search(OLA, "wigilia"), ["Wigilia orkiestry w piątek, przynieście kubki"]);
    assert.deepEqual(await search(OLA, "PIATEK kubki"), ["Wigilia orkiestry w piątek, przynieście kubki"]);
    assert.deepEqual(await search(OLA, "grzaniec"), ["Wigilia orkiestry w piątek, przynieście kubki"]);
    assert.deepEqual(await search(OLA, "stanczak"), ["Wigilia orkiestry w piątek, przynieście kubki"]);
    assert.deepEqual(await search(OLA, "proba stycznia"), [""]);
    assert.deepEqual(await search(OLA, "pizza"), ["Ankieta w aplikacji"]);
    assert.deepEqual(await search(OLA, "wigilia pizza"), []);
    assert.deepEqual(await search(OLA, "w"), []);
    assert.deepEqual(await search(OLA, "   "), []);
  });

  it("is for signed-in members only", async () => {
    await assert.rejects(as("anon", null, "select public.search_feed('wigilia')"), /permission denied/);
    await assert.rejects(as("authenticated", null, "select public.search_feed('wigilia')"), /not_authenticated/);
  });
});
