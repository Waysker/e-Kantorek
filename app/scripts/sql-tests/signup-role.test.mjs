// Runs migration 054 on PGlite: the role of a new account never comes from the
// data the person signing up sends.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";

const MIGRATION = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations/054_signup_role_member.sql"),
  "utf8",
);

let db;
let next = 0;

async function signUp(userMeta, appMeta = {}) {
  const id = `00000000-0000-0000-0000-0000000000${String(++next).padStart(2, "0")}`;
  await db.query("insert into auth.users values ($1, $2, $3)", [id, userMeta, appMeta]);
  const { rows } = await db.query("select role from public.profiles where id = $1", [id]);
  return rows[0].role;
}

const person = { firstName: "Jan", lastName: "Kowalski", instrument: "Tuba" };

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb, raw_app_meta_data jsonb);
    create type public.oragh_instrument as enum ('Tuba');
    create table public.profiles (
      id uuid primary key, first_name text, last_name text, full_name text,
      instrument public.oragh_instrument, role text not null default 'member', updated_at timestamptz
    );
    grant insert, select on public.profiles to authenticated;
    create function public.canonicalize_instrument_label(raw_value text) returns text language sql as 'select raw_value';
    create function public.normalize_profile_role(raw_value text) returns text language sql as 'select raw_value';
  `);
  await db.exec(MIGRATION);
  await db.exec(`
    create trigger trg_auth_user_created_profile after insert on auth.users
    for each row execute function public.handle_new_auth_user_profile();
  `);
});

after(async () => {
  await db?.close();
});

describe("sign-up role (054)", () => {
  it("ignores a role sent by the person signing up", async () => {
    for (const role of ["admin", "board", "section"]) {
      assert.equal(await signUp({ ...person, role }), "member");
    }
  });

  it("takes a role from app metadata, which only the server writes", async () => {
    assert.equal(await signUp(person, { role: "board" }), "board");
  });

  it("makes a row inserted by a client a member", async () => {
    await db.exec("set role authenticated");
    await db.exec(`
      insert into public.profiles (id, first_name, last_name, full_name, instrument, role)
      values ('00000000-0000-0000-0000-0000000000aa', 'A', 'B', 'A B', 'Tuba', 'admin')
    `);
    await db.exec("reset role");
    const { rows } = await db.query("select role from public.profiles where first_name = 'A'");
    assert.equal(rows[0].role, "member");
  });
});
