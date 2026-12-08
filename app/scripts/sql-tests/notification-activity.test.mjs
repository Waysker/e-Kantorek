// Runs migrations 034–046 (without storage) on PGlite: who got a notification,
// who opened and saw, readable by admins only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations");
const migration = (name) => readFileSync(path.join(MIGRATIONS_DIR, name), "utf8");

const ANNA = "00000000-0000-0000-0000-0000000000a1";
const ADMIN = "00000000-0000-0000-0000-0000000000c3";
const UNCONFIRMED = "00000000-0000-0000-0000-0000000000d1";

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

const record = (uid, kind, ids, action) =>
  as("authenticated", uid, "select public.record_activity($1, $2::text[], $3)", [kind, ids, action]);
const overview = async (uid) =>
  (await as("authenticated", uid, "select public.admin_push_overview() as o")).rows[0].o;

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
    insert into auth.users values ('${ANNA}', now()), ('${ADMIN}', now()), ('${UNCONFIRMED}', null);
    create table public.profiles (id uuid primary key, full_name text, role text);
    insert into public.profiles values
      ('${ANNA}', 'Anna Raczkowska', 'member'),
      ('${ADMIN}', 'Admin Testowy', 'admin'),
      ('${UNCONFIRMED}', 'Nie Potwierdzony', 'member');
  `);
  for (const name of ["001_forum_snapshot_cache.sql", "034_push_notifications.sql", "035_feed.sql", "037_feed_facebook_import.sql", "046_notification_activity.sql"]) {
    await db.exec(migration(name));
  }
});

after(async () => {
  await db?.close();
});

describe("notification activity (046)", () => {
  it("counts sent, opened from the notification and seen, once per person", async () => {
    const postId = (
      await as("authenticated", ADMIN, "select public.create_feed_post('Próba w piątek', null, '[]'::jsonb) as id")
    ).rows[0].id;
    await as("service_role", null, "insert into public.push_sends (kind, ref_id, profile_id) values ('post', $1, $2)", [postId, ANNA]);
    // As the owner: Supabase's default grants to service_role are not in PGlite.
    await db.query(
      "insert into public.push_subscriptions (profile_id, endpoint, p256dh, auth_secret, user_agent) values ($1, 'https://push.example/1', repeat('k', 87), repeat('a', 22), 'Mozilla Android')",
      [ANNA],
    );

    await record(ADMIN, "post", [postId, postId, "not-a-post"], "seen");
    await record(ANNA, "post", [postId], "seen");
    await record(ANNA, "post", [postId], "push");
    await record(ANNA, "post", [postId], "open");
    await record(ANNA, "event", ["forum-event-12"], "open");

    const data = await overview(ADMIN);
    assert.deepEqual(
      data.people.map((p) => [p.name, p.devices]).sort(),
      [["Admin Testowy", []], ["Anna Raczkowska", ["Android"]]],
    );
    const post = data.items.find((item) => item.kind === "post");
    assert.equal(post.title, "Admin Testowy");
    assert.equal(post.text, "Próba w piątek");
    assert.deepEqual(post.sent, ["Anna Raczkowska"]);
    assert.deepEqual(post.fromPush, ["Anna Raczkowska"]);
    assert.deepEqual(post.opened, ["Anna Raczkowska"]);
    assert.equal(post.seen.length, 2);
    assert.equal(data.items.find((item) => item.kind === "event").refId, "forum-event-12");
    assert.equal(data.items.length, 2);
  });

  it("is closed to members and to direct reads", async () => {
    await assert.rejects(overview(ANNA), /admin_only/);
    await assert.rejects(as("authenticated", ANNA, "select * from public.activity_views"), /permission denied/);
    await assert.rejects(as("authenticated", ANNA, "select * from public.push_sends"), /permission denied/);
    await assert.rejects(record(ANNA, "post", ["x"], "delete"), /invalid_activity/);
  });
});
