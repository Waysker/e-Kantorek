// Announcements for one group are not shown to the others.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isNewsVisibleTo } from "../src/news/audience.ts";

describe("news audience", () => {
  it("shows an entry without roles to everyone", () => {
    for (const role of ["member", "section", "board", "admin"]) {
      assert.equal(isNewsVisibleTo(undefined, role), true);
      assert.equal(isNewsVisibleTo([], role), true);
    }
  });

  it("shows an entry with roles only to those roles", () => {
    assert.equal(isNewsVisibleTo(["board", "admin"], "board"), true);
    assert.equal(isNewsVisibleTo(["board", "admin"], "admin"), true);
    assert.equal(isNewsVisibleTo(["board", "admin"], "member"), false);
    assert.equal(isNewsVisibleTo(["board", "admin"], "section"), false);
  });
});
