import assert from "node:assert/strict";
import test from "node:test";

import { combineOverrideSources, fetchRequiredOverridesRow } from "./forum-overrides.mjs";

const ROW = { overrides_key: "forum", payload: { byUid: { 888: "Oboje" } } };
const failure = { data: null, error: { message: "upstream connect error" } };

/** A query stub that plays back one outcome per call and records the waits. */
function harness(outcomes) {
  const state = { calls: 0, delays: [] };
  state.options = {
    query: async () => {
      const outcome = outcomes[Math.min(state.calls, outcomes.length - 1)];
      state.calls += 1;
      if (outcome instanceof Error) {
        throw outcome;
      }
      return outcome;
    },
    sleep: async (ms) => {
      state.delays.push(ms);
    },
    warn: () => {},
  };
  return state;
}

test("returns the row on the first successful query", async () => {
  const state = harness([{ data: ROW, error: null }]);

  assert.deepEqual(await fetchRequiredOverridesRow(state.options), ROW);
  assert.equal(state.calls, 1);
  assert.deepEqual(state.delays, []);
});

test("retries returned errors and thrown errors with growing delays", async () => {
  const state = harness([failure, new TypeError("fetch failed"), { data: ROW, error: null }]);

  assert.deepEqual(await fetchRequiredOverridesRow(state.options), ROW);
  assert.equal(state.calls, 3);
  assert.deepEqual(state.delays, [1000, 2000]);
});

test("throws after the last attempt instead of falling back", async () => {
  const state = harness([failure]);

  await assert.rejects(
    fetchRequiredOverridesRow(state.options),
    /after 4 attempts: upstream connect error/,
  );
  assert.equal(state.calls, 4);
  assert.deepEqual(state.delays, [1000, 2000, 4000]);
});

test("throws at once when the row is missing", async () => {
  const state = harness([{ data: null, error: null }]);

  await assert.rejects(fetchRequiredOverridesRow(state.options), /no instrument overrides row/);
  assert.equal(state.calls, 1);
});

test("combines sources bucket by bucket, later ones winning", () => {
  const combined = combineOverrideSources(
    { byUid: { 1: "Flety", 2: "Tuby" } },
    null,
    { byUid: { 2: "Oboje" }, byFullName: { "Jan Nowak": "Puzony" } },
  );

  assert.deepEqual(combined, {
    byUid: { 1: "Flety", 2: "Oboje" },
    byFullName: { "Jan Nowak": "Puzony" },
    byUsername: {},
  });
});
