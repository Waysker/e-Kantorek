// Runs migrations 035–039 and 041–043 on PGlite: who liked a post on Facebook
// (counted once with likes in the app) and Facebook photos as avatars (once,
// never over a member's own photo). Also: the manual import RPC is gone.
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
const likers = async (uid, id) =>
  (await as("authenticated", uid, "select full_name from public.feed_people($1)", [id])).rows.map((r) => r.full_name).sort();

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
  ]) {
    await db.exec(migration(name));
  }
});

after(async () => {
  await db?.close();
});

describe("facebook likes (043)", () => {
  let id;

  it("stores who reacted, counts a member's FB and app like once, and lists names", async () => {
    id = (await sync({
      externalId: "5001",
      authorName: "Daria Makarska",
      createdAt: new Date(Date.now() - 3600_000).toISOString(),
      body: "Próba w czwartek",
      likeCount: 3,
      comments: [],
    })).id;
    // The board approves "Ania Raczkowska" = Anna's account (042).
    await db.query(
      `insert into public.feed_facebook_name_links (name_key, facebook_name, profile_id) values ('ania raczkowska', 'Ania Raczkowska', '${ANNA}')`,
    );
    // Before the list: Anna likes in the app, so 3 on FB + 1.
    await as("authenticated", ANNA, "select public.toggle_feed_reaction($1)", [id]);
    assert.equal((await post(ANNA, id)).likeCount, 4);

    const state0 = await service("select * from public.facebook_likes_state(array['5001'])");
    assert.equal(state0[0].likes_synced_at, null);

    const reactors = [
      { id: "101", name: "Ania Raczkowska" },
      { id: "102", name: "Paulina Bochaczyk" },
      { id: "103", name: "Kasia Rech" },
      { id: "x", name: "bez id" },
    ];
    const stored = (await service("select public.sync_facebook_reactions('5001', 3, $1::jsonb) as n", [JSON.stringify(reactors)]))[0].n;
    assert.equal(stored, 3);
    const detail = await post(ANNA, id);
    assert.equal(detail.likeCount, 3, "Anna's app like is already among the FB likes");
    assert.equal(detail.likedByMe, true);
    assert.deepEqual(await likers(OLA, id), ["Anna Raczkowska", "Kasia Rech", "Paulina Bochaczyk"]);

    // Ola likes in the app: counted on top.
    await as("authenticated", OLA, "select public.toggle_feed_reaction($1)", [id]);
    assert.equal((await post(OLA, id)).likeCount, 4);
    assert.deepEqual(await likers(OLA, id), ["Anna Raczkowska", "Kasia Rech", "Ola Kowalska", "Paulina Bochaczyk"]);

    const state = await service("select * from public.facebook_likes_state(array['5001', '9999'])");
    assert.equal(state.length, 1);
    assert.equal(state[0].likes_synced_count, 3);
    assert.ok(state[0].likes_synced_at);
  });

  it("replaces the list on the next read and is for service_role only", async () => {
    await service("select public.sync_facebook_reactions('5001', 1, $1::jsonb)", [JSON.stringify([{ id: "103", name: "Kasia Rech" }])]);
    assert.deepEqual(await likers(OLA, id), ["Anna Raczkowska", "Kasia Rech", "Ola Kowalska"]);
    await assert.rejects(
      as("authenticated", BOARD, "select public.sync_facebook_reactions('5001', 1, '[]'::jsonb)"),
      /permission denied/,
    );
    await assert.rejects(service("select public.sync_facebook_reactions('nope', 1, '[]'::jsonb)"), /unknown_post/);
  });

  it("drops the manual import", async () => {
    await assert.rejects(
      as("authenticated", BOARD, "select public.import_feed_post('{}'::jsonb)"),
      /does not exist/,
    );
  });
});

describe("facebook avatars (043)", () => {
  const people = JSON.stringify([
    { id: "101", name: "Ania Raczkowska" },
    { id: "102", name: "Paulina Bochaczyk" },
    { id: "103", name: "Kasia Rech" },
  ]);

  it("offers linked members without a photo, sets it once, never over their own", async () => {
    // Paulina already has her own photo.
    await as("authenticated", BOARD, `select public.set_my_avatar('${BOARD}/own.jpg')`);
    const candidates = await service("select * from public.facebook_avatar_candidates($1::jsonb)", [people]);
    assert.deepEqual(candidates.map((c) => [c.fb_user_id, c.profile_id]), [["101", ANNA]]);

    await assert.rejects(service(`select public.apply_facebook_avatar('${ANNA}', '${BOARD}/facebook-1.jpg')`), /invalid_avatar_path/);
    const applied = (await service(`select public.apply_facebook_avatar('${ANNA}', '${ANNA}/facebook-1.jpg') as ok`))[0].ok;
    assert.equal(applied, true);
    assert.equal((await as("authenticated", ANNA, "select public.get_my_avatar() as p")).rows[0].p, `${ANNA}/facebook-1.jpg`);

    // Anna removes it: the bot does not bring it back.
    await as("authenticated", ANNA, "select public.clear_my_avatar()");
    assert.equal((await service("select * from public.facebook_avatar_candidates($1::jsonb)", [people])).length, 0);
  });

  it("records a member with nothing to copy and refuses other roles", async () => {
    await db.query(`delete from public.profile_avatars where profile_id = '${BOARD}'`);
    assert.equal((await service("select * from public.facebook_avatar_candidates($1::jsonb)", [people])).length, 1);
    assert.equal((await service(`select public.apply_facebook_avatar('${BOARD}', null) as ok`))[0].ok, false);
    assert.equal((await service("select * from public.facebook_avatar_candidates($1::jsonb)", [people])).length, 0);
    await assert.rejects(
      as("authenticated", BOARD, "select * from public.facebook_avatar_candidates('[]'::jsonb)"),
      /permission denied/,
    );
  });
});
