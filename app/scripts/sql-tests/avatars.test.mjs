// Runs migrations 039 and 040 on PGlite: profile photos. A member sets and
// removes only their own photo (path in their uid folder); Kantorek JSON
// carries authorAvatarPath for posts and comments; Storage policies let
// members read every photo and write only under their own folder.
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

const ANIA = "00000000-0000-0000-0000-0000000000a1";
const BARTEK = "00000000-0000-0000-0000-0000000000b2";
const BOARD = "00000000-0000-0000-0000-0000000000c3";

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

const one = async (uid, sql, params) => (await as(uid, sql, params)).rows[0];
const myAvatar = async (uid) => (await one(uid, "select public.get_my_avatar() as p")).p;
const setAvatar = async (uid, p) => (await one(uid, "select public.set_my_avatar($1) as old", [p])).old;

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls; -- as in Supabase
    create schema auth;
    create table auth.users (id uuid primary key, email_confirmed_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    insert into auth.users values ('${ANIA}'), ('${BARTEK}'), ('${BOARD}');
    create table public.profiles (id uuid primary key, full_name text, role text);
    insert into public.profiles values
      ('${ANIA}', 'Ania Raczkowska', 'member'),
      ('${BARTEK}', 'Bartek Nowak', 'section'),
      ('${BOARD}', 'Paulina Bochaczyk', 'board');

    -- A minimal stand-in for Supabase Storage.
    create schema storage;
    grant usage on schema storage to authenticated;
    create table storage.buckets (id text primary key, name text, public boolean,
      file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id serial primary key, bucket_id text, name text);
    alter table storage.objects enable row level security;
    grant select, insert, delete on storage.objects to authenticated;
    grant usage on sequence storage.objects_id_seq to authenticated;
    create function storage.foldername(name text) returns text[] language sql immutable as $$
      select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  `);
  await db.exec(migration("001_forum_snapshot_cache.sql"));
  await db.exec(migration("034_push_notifications.sql"));
  await db.exec(migration("035_feed.sql"));
  await db.exec(migration("037_feed_facebook_import.sql"));
  await db.exec(migration("038_feed_link_accounts.sql"));
  await db.exec(migration("039_profile_avatars.sql"));
  await db.exec(migration("040_avatars_storage.sql"));
});

after(async () => {
  await db?.close();
});

describe("profile avatars (039)", () => {
  it("sets, replaces and clears only the caller's own photo", async () => {
    assert.equal(await myAvatar(ANIA), null);
    assert.equal(await setAvatar(ANIA, `${ANIA}/k1.jpg`), null);
    assert.equal(await myAvatar(ANIA), `${ANIA}/k1.jpg`);
    // Replacing returns the old path so the client can remove that file.
    assert.equal(await setAvatar(ANIA, `${ANIA}/k2.jpg`), `${ANIA}/k1.jpg`);
    assert.equal(await myAvatar(BARTEK), null);
    assert.equal((await one(ANIA, "select public.clear_my_avatar() as p")).p, `${ANIA}/k2.jpg`);
    assert.equal(await myAvatar(ANIA), null);
    assert.equal((await one(ANIA, "select public.clear_my_avatar() as p")).p, null);
  });

  it("refuses paths outside the caller's folder, odd names and anonymous callers", async () => {
    await assert.rejects(setAvatar(BARTEK, `${ANIA}/k3.jpg`), /invalid_avatar_path/);
    await assert.rejects(setAvatar(BARTEK, `${BARTEK}/../${ANIA}/k3.jpg`), /invalid_avatar_path/);
    await assert.rejects(setAvatar(BARTEK, `${BARTEK}/a/b.jpg`), /invalid_avatar_path/);
    await assert.rejects(setAvatar(BARTEK, `${BARTEK}/k.gif`), /invalid_avatar_path/);
    await assert.rejects(setAvatar(BARTEK, null), /invalid_avatar_path/);
    await assert.rejects(setAvatar(null, `${ANIA}/k.jpg`), /not_authenticated/);
    await assert.rejects(as(null, "select public.clear_my_avatar()"), /not_authenticated/);
  });

  it("refuses direct access to the table", async () => {
    await assert.rejects(as(ANIA, "select * from public.profile_avatars"), /permission denied/);
    await assert.rejects(
      as(ANIA, "insert into public.profile_avatars values ($1, 'x')", [ANIA]),
      /permission denied/,
    );
  });

  it("adds authorAvatarPath to posts and comments; imported posts without an account have none", async () => {
    await setAvatar(ANIA, `${ANIA}/k4.webp`);
    const { id } = await one(ANIA, "select public.create_feed_post('Hej', null, '[]'::jsonb) as id");
    await as(BARTEK, "select public.add_feed_comment($1, 'Cześć')", [id]);
    await as(ANIA, "select public.add_feed_comment($1, 'Dzięki')", [id]);

    const [first] = (await one(BARTEK, "select public.list_feed(20, null) as f")).f;
    assert.equal(first.id, id);
    assert.equal(first.authorAvatarPath, `${ANIA}/k4.webp`);

    const detail = (await one(BARTEK, "select public.get_feed_post($1) as p", [id])).p;
    assert.equal(detail.post.authorAvatarPath, `${ANIA}/k4.webp`);
    assert.deepEqual(
      detail.comments.map((c) => [c.authorName, c.authorAvatarPath]),
      [
        ["Bartek Nowak", null],
        ["Ania Raczkowska", `${ANIA}/k4.webp`],
      ],
    );

    const payload = { authorName: "Ktoś z Facebooka", createdAt: "2026-10-01T10:00:00+02:00", body: "Stary wpis" };
    const imported = (await one(BOARD, "select public.import_feed_post($1::jsonb) as id", [JSON.stringify(payload)])).id;
    const importedPost = (await one(ANIA, "select public.get_feed_post($1) as p", [imported])).p.post;
    assert.equal(importedPost.authorName, "Ktoś z Facebooka");
    assert.equal(importedPost.authorAvatarPath, null);
  });
});

describe("avatars storage (040)", () => {
  it("creates a private 1 MB bucket for JPEG, PNG and WebP", async () => {
    const { rows } = await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars'");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].public, false);
    assert.equal(Number(rows[0].file_size_limit), 1048576);
    assert.deepEqual(rows[0].allowed_mime_types, ["image/jpeg", "image/png", "image/webp"]);
  });

  it("lets members upload and delete only in their own folder and read every photo", async () => {
    await as(ANIA, "insert into storage.objects (bucket_id, name) values ('avatars', $1)", [`${ANIA}/k5.jpg`]);
    await assert.rejects(
      as(BARTEK, "insert into storage.objects (bucket_id, name) values ('avatars', $1)", [`${ANIA}/k6.jpg`]),
      /row-level security/,
    );
    const seen = await as(BARTEK, "select name from storage.objects where bucket_id = 'avatars'");
    assert.deepEqual(seen.rows.map((r) => r.name), [`${ANIA}/k5.jpg`]);
    const deletedByOther = await as(BARTEK, "delete from storage.objects where name = $1 returning name", [`${ANIA}/k5.jpg`]);
    assert.equal(deletedByOther.rows.length, 0);
    const deletedByOwner = await as(ANIA, "delete from storage.objects where name = $1 returning name", [`${ANIA}/k5.jpg`]);
    assert.equal(deletedByOwner.rows.length, 1);
  });
});
