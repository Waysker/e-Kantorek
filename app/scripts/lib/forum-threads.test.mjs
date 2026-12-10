import assert from "node:assert/strict";
import test, { describe, it } from "node:test";

import { defaultMinEventYear, discoverConcertThreads, extractStartClock, extractThreadTitle } from "./forum-threads.mjs";

const BASE_URL = "https://forum.example/forum";

const row = (tid, title) => `<span id="tid_${tid}"><a href="showthread.php?tid=${tid}">${title}</a></span>`;

const listPage = [
  row(1, "2024.12.04 Stary koncert"),
  row(2, "2025.12.04 Zeszłoroczny koncert"),
  row(3, "2026.12.03 Koncert zimowy"),
  row(4, "2027.01.28 Koncert noworoczny"),
  row(5, "2028.05.30 Koncert za dwa lata"),
  row(6, "Koncerty ORAGH"),
  '<a href="showthread.php?tid=3&amp;action=lastpost" title="Ostatnie posty">&gt;</a>',
].join("");

test("imports the previous, current and later years", () => {
  const minEventYear = defaultMinEventYear(new Date("2026-11-30T12:00:00Z"));
  const threads = discoverConcertThreads(listPage, BASE_URL, { minEventYear });

  assert.deepEqual(
    threads.map((thread) => thread.threadId),
    ["2", "3", "4", "5"],
  );
  assert.equal(threads[2].url, "https://forum.example/forum/showthread.php?tid=4");
});

test("the oldest year follows the Warsaw calendar", () => {
  assert.equal(defaultMinEventYear(new Date("2026-12-31T22:59:00Z")), 2025);
  assert.equal(defaultMinEventYear(new Date("2026-12-31T23:00:00Z")), 2026);
});

test("skips threads already seen on another forum page", () => {
  const seenThreadIds = new Set();
  discoverConcertThreads(row(4, "2027.01.28 Koncert noworoczny"), BASE_URL, { minEventYear: 2025, seenThreadIds });

  assert.deepEqual(discoverConcertThreads(listPage, BASE_URL, { minEventYear: 2027, seenThreadIds }).map((t) => t.threadId), ["5"]);
});

test("keeps the whole thread title, including a dash", () => {
  const html = "<html><head><title>2026.12.11 Barbórka AGH - kopalnia  Wieliczka</title></head></html>";

  assert.equal(extractThreadTitle(html), "2026.12.11 Barbórka AGH - kopalnia Wieliczka");
});

describe("extractStartClock", () => {
  it("reads the Godzina entry, also on the next line", () => {
    assert.deepEqual(extractStartClock("Godzina:\n18:00 - zbiórka"), { hour: 18, minute: 0 });
  });

  it("falls back to the first line of the schedule", () => {
    const description = "Termin: 11.12.2026 (piątek)\n10:00 - zbiórka w kotłowni\nok. 12:45 - koncert w A0";
    assert.deepEqual(extractStartClock(description), { hour: 10, minute: 0 });
  });

  it("does not read a date as a time", () => {
    assert.equal(extractStartClock("04.12 - próba\nTermin: 04.12.2026"), null);
  });
});
