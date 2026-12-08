import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { matchSheetEvents } from "../supabase/functions/sheet_to_supabase_sync/event_identity.mjs";

const row = (event_id, event_date, title, source_column) => ({
  event_id,
  event_date,
  title,
  source_column,
  source_sheet_id: "sheet",
  source_gid: "dec",
});
const ids = (result) => [...result.idMap.values()];

describe("matchSheetEvents", () => {
  const existing = [
    row("proba-01", "2026-12-01", "Próba", "E"),
    row("gwarek", "2026-12-03", "Gwarek", "F"),
    row("kolegiata", "2026-12-04", "Barbórka w Kolegiacie", "G"),
  ];

  it("keeps ids when a column is inserted in the middle", () => {
    const result = matchSheetEvents(
      [
        row("new-1", "2026-12-01", "Próba", "E"),
        row("new-2", "2026-12-01", "AGH Święta Dzieciom", "F"),
        row("new-3", "2026-12-03", "Gwarek", "G"),
        row("new-4", "2026-12-04", "Barbórka w Kolegiacie", "H"),
      ],
      existing,
    );
    assert.deepEqual(ids(result), ["proba-01", "new-2", "gwarek", "kolegiata"]);
    assert.deepEqual(result.releaseCellIds, ["gwarek", "kolegiata"]);
    assert.deepEqual(result.displacedIds, []);
  });

  it("follows a rename and a date correction in place", () => {
    const result = matchSheetEvents(
      [
        row("a", "2026-12-01", "Próba generalna", "E"),
        row("b", "2026-12-02", "Gwarek", "F"),
        existing[2],
      ],
      existing,
    );
    assert.deepEqual(ids(result), ["proba-01", "gwarek", "kolegiata"]);
    assert.deepEqual(result.releaseCellIds, []);
  });

  it("displaces the row of a deleted column", () => {
    const result = matchSheetEvents(
      [existing[0], row("b", "2026-12-04", "Barbórka w Kolegiacie", "F")],
      existing,
    );
    assert.deepEqual(ids(result), ["proba-01", "kolegiata"]);
    assert.deepEqual(result.releaseCellIds, ["gwarek", "kolegiata"]);
    assert.deepEqual(result.displacedIds, ["gwarek"]);
  });

  it("gives the app-created event its column instead of adding a second row", () => {
    const appRows = [row("app-mecz", "2026-12-03", "Mecz charytatywny AGHxUJ", null), row("app-w", "2026-12-11", "Barbórka AGH Kopalnia Wieliczka", null)];
    const result = matchSheetEvents(
      [row("a", "2026-12-03", "Mecz charytatywny AGHxUJ", "H"), row("b", "2026-12-11", "Wieliczka", "I")],
      [...existing, ...appRows],
    );
    assert.deepEqual(ids(result), ["app-mecz", "app-w"]);
  });

  it("does not reuse an id that now belongs to another event", () => {
    const result = matchSheetEvents(
      [row("gwarek", "2026-12-10", "Próba", "H")],
      existing,
    );
    assert.deepEqual(ids(result), ["gwarek-2"]);
  });

  it("leaves a row alone when its column could not be parsed", () => {
    const result = matchSheetEvents([existing[0]], existing);
    assert.deepEqual(result.releaseCellIds, []);
    assert.deepEqual(result.displacedIds, []);
  });
});
