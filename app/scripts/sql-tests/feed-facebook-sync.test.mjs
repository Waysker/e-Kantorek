// Runs migrations 035–038, 041 and 042 on PGlite: the bot that copies the Facebook
// group into Kantorek. Only service_role syncs; posts and comments are matched
// by Facebook id; the board's edits, links and deletions survive later syncs.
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
const BOARD = "00000000-0000-0000-0000-0000000000c3";
const JAN1 = "00000000-0000-0000-0000-0000000000d1";
const JAN2 = "00000000-0000-0000-0000-0000000000d2";
const UNCONFIRMED = "00000000-0000-0000-0000-0000000000e1";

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

const sync = async (payload) =>
  (await as("service_role", null, "select public.sync_facebook_post($1::jsonb) as r", [JSON.stringify(payload)])).rows[0].r;
const post = async (id) =>
  (await as("authenticated", ANIA, "select public.get_feed_post($1) as p", [id])).rows[0].p;

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();

const base = () => ({
  externalId: "1001",
  externalUrl: "https://www.facebook.com/groups/kantorek/posts/1001/",
  authorName: "Michał Ziobro",
  createdAt: hoursAgo(2),
  body: "Próba generalna w czwartek o 18:00",
  likeCount: 3,
  poll: { question: "Będziesz?", multiple: false, options: [{ label: "Tak", votes: 5 }, { label: "Nie", votes: 1 }] },
  comments: [{ externalId: "2001", authorName: "Ola Kowalska", body: "Będę", createdAt: hoursAgo(1) }],
});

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
    insert into auth.users values ('${ANIA}'), ('${BOARD}'), ('${JAN1}'), ('${JAN2}');
    insert into auth.users values ('${UNCONFIRMED}', null);
    create table public.profiles (id uuid primary key, full_name text, role text);
    insert into public.profiles values
      ('${ANIA}', 'Ania Raczkowska', 'member'),
      ('${BOARD}', 'Paulina Bochaczyk', 'board'),
      ('${JAN1}', 'Jan Kowalski', 'member'),
      ('${JAN2}', 'Jan  Kowalski', 'member'),
      ('${UNCONFIRMED}', 'Ola Kowalska', 'member');
  `);
  for (const name of [
    "001_forum_snapshot_cache.sql",
    "034_push_notifications.sql",
    "035_feed.sql",
    "037_feed_facebook_import.sql",
    "038_feed_link_accounts.sql",
    "041_feed_facebook_sync.sql",
    "042_feed_facebook_name_links.sql",
  ]) {
    await db.exec(migration(name));
  }
});

after(async () => {
  await db?.close();
});

describe("facebook sync (041)", () => {
  let first;

  it("is for service_role only", async () => {
    await assert.rejects(
      as("authenticated", BOARD, "select public.sync_facebook_post($1::jsonb)", [JSON.stringify(base())]),
      /permission denied/,
    );
  });

  it("creates a post with a closed poll and comments, announced with the FB name", async () => {
    const r = await sync(base());
    assert.equal(r.status, "created");
    assert.equal(r.newComments, 1);
    first = r.id;
    const detail = await post(first);
    assert.equal(detail.post.authorName, "Michał Ziobro");
    assert.equal(detail.post.source, "facebook");
    assert.equal(detail.post.likeCount, 3);
    assert.equal(detail.post.poll.closed, true);
    assert.deepEqual(detail.comments.map((c) => [c.authorName, c.body]), [["Ola Kowalska", "Będę"]]);
    const claimed = (await db.query("select author_name, fresh from public.claim_feed_posts_for_push()")).rows;
    assert.deepEqual(claimed, [{ author_name: "Michał Ziobro", fresh: true }]);
  });

  it("updates likes, votes and text and adds only new comments", async () => {
    const next = base();
    next.likeCount = 7;
    next.body = "Próba generalna w czwartek o 18:30";
    next.poll.options = [{ label: "Tak", votes: 9 }, { label: "Nie", votes: 2 }, { label: "Spóźnię się", votes: 1 }];
    next.comments.push({ externalId: "2002", authorName: "Jan Nowak", body: "Też", createdAt: hoursAgo(0.5) });
    const r = await sync(next);
    assert.deepEqual([r.status, r.id, r.newComments], ["updated", first, 1]);
    const detail = await post(first);
    assert.equal(detail.post.likeCount, 7);
    assert.equal(detail.post.body, "Próba generalna w czwartek o 18:30");
    assert.deepEqual(detail.post.poll.options.map((o) => [o.label, o.votes]), [["Tak", 9], ["Nie", 2], ["Spóźnię się", 1]]);
    assert.equal(detail.comments.length, 2);
    // Synced again: nothing new, no push.
    assert.equal((await sync(next)).newComments, 0);
    assert.equal((await db.query("select * from public.claim_feed_posts_for_push()")).rows.length, 0);
  });

  it("keeps the board's correction and account link", async () => {
    await as("authenticated", BOARD, "select public.update_feed_post($1, 'Poprawione przez zarząd')", [first]);
    await as("authenticated", BOARD, "select public.set_feed_author($1, $2)", [first, ANIA]);
    await sync({ ...base(), body: "Inny tekst z FB" });
    const detail = await post(first);
    assert.equal(detail.post.body, "Poprawione przez zarząd");
    assert.equal(detail.post.authorName, "Ania Raczkowska");
  });

  it("does not bring back what was deleted in the app", async () => {
    const detail = await post(first);
    const ola = detail.comments.find((c) => c.body === "Będę");
    await as("authenticated", BOARD, "select public.delete_feed_comment($1)", [ola.id]);
    assert.equal((await sync(base())).newComments, 0);

    await as("authenticated", BOARD, "select public.delete_feed_post($1)", [first]);
    const r = await sync(base());
    assert.equal(r.status, "skipped");
    assert.equal((await db.query("select count(*)::int as n from public.feed_posts where external_id = '1001'")).rows[0].n, 0);
  });

  it("finds a post imported by hand through the id in its link", async () => {
    const { rows } = await as("authenticated", BOARD, "select public.import_feed_post($1::jsonb) as id", [
      JSON.stringify({
        authorName: "Ania Raczkowska",
        createdAt: "2026-11-28T12:00:00+01:00",
        body: "[warsztaty 2026]",
        externalUrl: "https://www.facebook.com/groups/123/permalink/1002/?mibextid=x",
      }),
    ]);
    const r = await sync({ ...base(), externalId: "1002", authorName: "Ania Raczkowska", createdAt: "2026-11-28T12:00:00+01:00", body: "[warsztaty 2026]", poll: null, comments: [] });
    assert.deepEqual([r.status, r.id], ["updated", rows[0].id]);
  });

  it("skips excluded authors (case and diacritics ignored) and their comments", async () => {
    await db.query("insert into public.feed_facebook_excluded_authors (name) values ('Zofia Żółć')");
    assert.equal((await sync({ ...base(), externalId: "1003", authorName: "zofia zolc" })).status, "skipped");
    const r = await sync({
      ...base(),
      externalId: "1004",
      poll: null,
      comments: [{ externalId: "2004", authorName: "Zofia Żółć", body: "Nie chcę tu być" }],
    });
    assert.deepEqual([r.status, r.newComments], ["created", 0]);
  });

  it("links new posts and comments to the one account with the same name, once", async () => {
    const r = await sync({
      ...base(),
      externalId: "1101",
      authorName: "ania  RACZKOWSKA",
      poll: null,
      comments: [
        { externalId: "2101", authorName: "Paulina Bochaczyk", body: "Super", createdAt: hoursAgo(1) },
        { externalId: "2102", authorName: "Jan Kowalski", body: "Dwa konta o tym nazwisku", createdAt: hoursAgo(1) },
        { externalId: "2103", authorName: "Ola Kowalska", body: "Konto bez potwierdzonego e-maila", createdAt: hoursAgo(1) },
      ],
    });
    const detail = await post(r.id);
    assert.equal(detail.post.authorId, ANIA);
    assert.equal(detail.post.authorName, "Ania Raczkowska");
    assert.equal(detail.post.mine, true);
    assert.deepEqual(detail.comments.map((c) => [c.body, c.authorId]), [
      ["Super", BOARD],
      ["Dwa konta o tym nazwisku", null],
      ["Konto bez potwierdzonego e-maila", null],
    ]);
    // Pushed without the author's own phone: author_id is set.
    const claimed = (await db.query("select id, author_id from public.claim_feed_posts_for_push()")).rows;
    assert.equal(claimed.find((c) => c.id === r.id).author_id, ANIA);

    // The board unlinks: later syncs do not link again.
    await as("authenticated", BOARD, "select public.set_feed_author($1, null)", [r.id]);
    await sync({ ...base(), externalId: "1101", authorName: "Ania Raczkowska", poll: null, comments: [] });
    assert.equal((await post(r.id)).post.authorId, null);
  });

  it("refuses posts without id, author, date or content; old posts are not announced", async () => {
    await assert.rejects(sync({ ...base(), externalId: "abc" }), /external_id_required/);
    await assert.rejects(sync({ ...base(), externalId: "1005", authorName: " " }), /author_required/);
    await assert.rejects(sync({ ...base(), externalId: "1005", createdAt: "wczoraj" }), /invalid_date/);
    await assert.rejects(sync({ ...base(), externalId: "1005", body: "", poll: null }), /empty_post/);
    await db.query("select * from public.claim_feed_posts_for_push()");
    await sync({ ...base(), externalId: "1006", createdAt: "2026-01-10T10:00:00+01:00", body: "x".repeat(6000), poll: null });
    assert.equal((await db.query("select * from public.claim_feed_posts_for_push()")).rows.length, 0);
    const { rows } = await db.query("select char_length(body) as n from public.feed_posts where external_id = '1006'");
    assert.equal(rows[0].n, 5000);
  });
});

describe("approved Facebook names (042)", () => {
  const ANNA = "00000000-0000-0000-0000-0000000000f1";

  before(async () => {
    await db.query(`insert into auth.users values ('${ANNA}')`);
    await db.query(`insert into public.profiles values ('${ANNA}', 'Anna Zielińska', 'member')`);
  });

  it("links once and applies to the name's other posts, comments and later syncs", async () => {
    const first = await sync({ ...base(), externalId: "3001", authorName: "Ania Zielińska", poll: null, comments: [] });
    const other = await sync({
      ...base(),
      externalId: "3002",
      authorName: "Michał Ziobro",
      poll: null,
      comments: [{ externalId: "4001", authorName: "Ania Zielinska", body: "Ja też", createdAt: hoursAgo(1) }],
    });
    assert.equal((await post(first.id)).post.authorId, null);

    await assert.rejects(as("authenticated", ANIA, "select public.set_feed_author($1, $2)", [first.id, ANNA]), /only_board/);
    await as("authenticated", BOARD, "select public.set_feed_author($1, $2)", [first.id, ANNA]);
    assert.equal((await post(first.id)).post.authorName, "Anna Zielińska");
    assert.equal((await post(other.id)).comments.find((c) => c.body === "Ja też").authorId, ANNA);

    const later = await sync({ ...base(), externalId: "3003", authorName: "ania zielinska", poll: null, comments: [] });
    assert.equal((await post(later.id)).post.authorId, ANNA);
  });

  it("unlinking forgets the name and unlinks what it linked", async () => {
    const ids = (await db.query("select id from public.feed_posts where external_id in ('3001', '3003') order by external_id")).rows.map((r) => r.id);
    await as("authenticated", BOARD, "select public.set_feed_author($1, null)", [ids[1]]);
    assert.equal((await post(ids[0])).post.authorId, null);
    assert.equal((await post(ids[1])).post.authorId, null);
    const next = await sync({ ...base(), externalId: "3004", authorName: "Ania Zielińska", poll: null, comments: [] });
    assert.equal((await post(next.id)).post.authorId, null);
  });

  it("on deploy, remembers names the board already linked by hand", async () => {
    await as("authenticated", BOARD, "select public.import_feed_post($1::jsonb)", [
      JSON.stringify({ authorName: "Kasia Nowak", authorProfileId: ANNA, createdAt: "2026-10-01T10:00:00+02:00", body: "ręcznie" }),
    ]);
    const synced = await sync({ ...base(), externalId: "3005", authorName: "Kasia Nowak", poll: null, comments: [] });
    assert.equal((await post(synced.id)).post.authorId, null);
    await db.exec(migration("042_feed_facebook_name_links.sql"));
    assert.equal((await post(synced.id)).post.authorId, ANNA);
  });
});
