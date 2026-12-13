// Runs migration 055 on PGlite: who is in after it, what a waiting account can
// reach, and who may decide.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";

const MIGRATION = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations/055_account_approval.sql"),
  "utf8",
);

const id = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const ADMIN = id(1);
const BOARD = id(2);
const VERIFIED = id(3);
const WAITING = id(4);
const UNCONFIRMED = id(5);

let db;

async function as(uid, sql, params = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('test.uid', $1, false)", [uid]);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec("reset role");
  }
}

// What PostgREST sets before running the pre-request function.
async function request(uid, requestPath, role = "authenticated") {
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ role })]);
  await db.query("select set_config('request.path', $1, false)", [requestPath]);
  return as(uid, "select public.require_approved_request()");
}

const statusOf = async (uid) =>
  (await db.query("select access_status from public.profiles where id = $1", [uid])).rows[0].access_status;

const decide = (actor, target, status) => as(actor, "select public.board_set_account_access($1, $2)", [target, status]);

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create role authenticator;
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid', true), '')::uuid $$;
    grant usage on schema auth to authenticated;

    create table public.profiles (
      id uuid primary key, full_name text, instrument text, role text not null default 'member',
      created_at timestamptz not null default now()
    );
    alter table public.profiles enable row level security;
    create policy own on public.profiles for select to authenticated using (auth.uid() = id);
    create policy edit on public.profiles for update to authenticated using (auth.uid() = id);
    grant select, update on public.profiles to authenticated;

    create table public.profile_forum_links (profile_id uuid, status text);
    create table public.events (title text);
    alter table public.events enable row level security;
    create policy read_all on public.events for select to authenticated using (true);
    grant select on public.events to authenticated;
    insert into public.events values ('Barbórka');

    create function public.forum_require_board_or_admin(p_action text) returns uuid
    language plpgsql stable security definer set search_path = public as $$
    begin
      if not exists (select 1 from profiles where id = auth.uid() and role in ('board', 'admin')) then
        raise exception 'Only board or admin can %.', p_action;
      end if;
      return auth.uid();
    end $$;

    insert into auth.users values
      ('${ADMIN}', 'admin@x.pl', now()), ('${BOARD}', 'board@x.pl', now()),
      ('${VERIFIED}', 'ver@x.pl', now()), ('${WAITING}', 'wait@x.pl', now()),
      ('${UNCONFIRMED}', 'un@x.pl', null);
    insert into public.profiles (id, full_name, instrument, role) values
      ('${ADMIN}', 'Admin', 'Tuba', 'admin'), ('${BOARD}', 'Zarząd', 'Tuba', 'board'),
      ('${VERIFIED}', 'Potwierdzony', 'Tuba', 'member'), ('${WAITING}', 'Obcy', 'Tuba', 'member'),
      ('${UNCONFIRMED}', 'Bez Maila', 'Tuba', 'member');
    insert into public.profile_forum_links values ('${VERIFIED}', 'verified'), ('${WAITING}', 'proposed');
  `);
  await db.exec(MIGRATION);
});

after(async () => {
  await db?.close();
});

describe("account approval (055)", () => {
  it("lets in roles and confirmed forum links, the rest waits", async () => {
    assert.equal(await statusOf(ADMIN), "approved");
    assert.equal(await statusOf(BOARD), "approved");
    assert.equal(await statusOf(VERIFIED), "approved");
    assert.equal(await statusOf(WAITING), "pending");
    assert.equal(await statusOf(UNCONFIRMED), "pending");
  });

  it("shows a waiting account no rows and no API beyond its own profile", async () => {
    assert.equal((await as(WAITING, "select * from public.events")).rows.length, 0);
    assert.equal((await as(VERIFIED, "select * from public.events")).rows.length, 1);
    await assert.rejects(request(WAITING, "/rpc/list_feed"), /not_approved/);
    await request(WAITING, "/rpc/my_account_access");
    await request(WAITING, "/profiles");
    await request(VERIFIED, "/rpc/list_feed");
    await request("", "/rpc/list_feed", "service_role");
  });

  it("does not let an account approve itself", async () => {
    await as(WAITING, "update public.profiles set access_status = 'approved' where id = $1", [WAITING]);
    assert.equal(await statusOf(WAITING), "pending");
    await assert.rejects(decide(WAITING, WAITING, "approved"), /Only board or admin/);
  });

  it("lists confirmed accounts that are not in, with their e-mail", async () => {
    const { rows } = await as(BOARD, "select * from public.list_account_requests()");
    assert.deepEqual(rows.map((row) => [row.profile_id, row.email]), [[WAITING, "wait@x.pl"]]);
  });

  it("announces each waiting account once", async () => {
    await db.query("update public.profiles set access_announced_at = null where id = $1", [WAITING]);
    const claim = () => db.query("select * from public.claim_account_requests_for_push()");
    assert.deepEqual((await claim()).rows.map((row) => row.id), [WAITING]);
    assert.equal((await claim()).rows.length, 0);
  });

  it("lets the board approve and block, within limits", async () => {
    await decide(BOARD, WAITING, "approved");
    assert.equal((await as(WAITING, "select * from public.events")).rows.length, 1);
    await decide(BOARD, WAITING, "blocked");
    assert.equal((await as(WAITING, "select * from public.events")).rows.length, 0);
    await assert.rejects(decide(BOARD, ADMIN, "blocked"), /Only admin/);
    await assert.rejects(decide(BOARD, BOARD, "blocked"), /your own/);
    await assert.rejects(decide(BOARD, UNCONFIRMED, "approved"), /not confirmed/);
    const audit = await db.query("select new_status from public.account_access_audit order by id");
    assert.deepEqual(audit.rows.map((row) => row.new_status), ["approved", "blocked"]);
  });

  it("shuts a blocked board member out of deciding", async () => {
    await decide(ADMIN, BOARD, "blocked");
    await assert.rejects(decide(BOARD, WAITING, "approved"), /not_approved/);
  });
});
