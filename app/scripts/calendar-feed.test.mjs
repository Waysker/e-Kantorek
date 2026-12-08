// The iCalendar text of calendar_feed: hours from the thread's schedule (else
// all day), the author's text as the description, escaped and folded lines.
import assert from "node:assert/strict";
import { describe, it } from "node:test";


// A computed path, so that tsc (which reads this file) does not follow it into
// the edge function: Deno needs the ".ts" in its imports, tsc rejects it.
const load = (file) => import(new URL(`../supabase/functions/calendar_feed/${file}.ts`, import.meta.url).href);
const { buildCalendar } = await load("ical");
const { findSchedule } = await load("schedule");

const generatedAt = new Date("2026-12-08T10:00:00Z");

describe("calendar_feed", () => {
  it("writes one VEVENT with a title without the forum date", () => {
    const text = buildCalendar(
      [
        {
          id: "forum-event-1129",
          title: "2027.05.30 Koncert, urodzinowy; finał",
          startsAt: "2027-05-30T19:00:00+02:00",
          venue: "Klub Studio",
          preview: "tego nie publikujemy",
          description: "Opis wątku.\n18:00 - zbiórka\n19:00 - koncert\nDresscode: mundury",
        },
      ],
      generatedAt,
    );
    assert.match(text, /^BEGIN:VCALENDAR\r\n/);
    assert.match(text, /\r\nUID:forum-event-1129@e-kantorek\r\n/);
    assert.match(text, /\r\nDTSTART:20270530T160000Z\r\nDTEND:20270530T190000Z\r\n/);
    assert.ok(text.replaceAll("\r\n ", "").includes("DESCRIPTION:Opis wątku.\\n18:00 - zbiórka\\n19:00 - koncert\\nDresscode: mundury\r\n"));
    assert.match(text, /\r\nSUMMARY:Koncert\\, urodzinowy\\; finał\r\n/);
    assert.match(text, /\r\nLOCATION:Klub Studio\r\n/);
    assert.doesNotMatch(text, /publikujemy/);
    assert.match(text, /END:VCALENDAR\r\n$/);
  });

  it("is an all-day event without a schedule, keeping what the thread says", () => {
    const text = buildCalendar(
      [
        {
          id: "forum-event-1133",
          title: "Koncert noworoczny",
          startsAt: "2027-01-31T19:00:00+01:00",
          description: "Termin: 31.01.2027\nGodzina: info bliżej terminu\nMiejsce: Klub",
        },
      ],
      generatedAt,
    );
    assert.match(text, /\r\nDTSTART;VALUE=DATE:20270131\r\nDTEND;VALUE=DATE:20270201\r\n/);
    assert.ok(text.replaceAll("\r\n ", "").includes("Godzina: info bliżej terminu\\nMiejsce: Klub"));
  });

  const minutes = (description, updates) => findSchedule(description, updates).minutes;
  const hm = (h, m = 0) => h * 60 + m;

  it("reads the schedule lines, with or without minutes", () => {
    assert.deepEqual(minutes("Godzina:\n10:30 - pakujemy\n17:00 - koncert"), { start: hm(10, 30), end: hm(19) });
    assert.deepEqual(minutes("Wyjazd prawdopodobnie koło 18\nok. 20:00 start koncertu"), { start: hm(18), end: hm(22) });
    assert.deepEqual(minutes("Godzina:\nsoundcheck\n18-19 - start koncertu (do ustalenia)"), { start: hm(18), end: hm(21) });
    assert.deepEqual(minutes("Godzina: wieczorne (ok. 21)"), { start: hm(21), end: hm(23) });
    assert.deepEqual(minutes("Start najprawdopodobniej o godzinie 19:00, więcej info"), { start: hm(19), end: hm(21) });
    assert.deepEqual(minutes("Godzina: 18.00-20.30"), { start: hm(18), end: hm(20, 30) });
    assert.deepEqual(minutes("22:00 - start\n01:00 - powrót"), { start: hm(22), end: hm(27) });
  });

  it("does not take dates, durations or head counts for times", () => {
    for (const text of [
      "Termin: 31.01.2027\nGodzina: info bliżej terminu",
      "Godzina: wieczorna, dokładna godzina bliżej terminu",
      "Wstępnie koncert ok. 15-20 minut. Krótkie granie 15-20 min.",
      "Na koncert potrzebujemy około 20 osób",
      "Termin: 04.12.2026 (piątek)",
    ]) {
      assert.equal(minutes(text), null, text);
    }
  });

  it("prefers a schedule added in a later post, not a single mention", () => {
    const updates = [
      { createdAt: "2027-01-02T10:00:00Z", body: "Godzinówka:\n16:00 - zbiórka\n18:00 - koncert" },
      { createdAt: "2027-01-03T10:00:00Z", body: "21:00 - tyle mamy salę" },
    ];
    assert.deepEqual(minutes("Godzina: info bliżej terminu", updates), { start: 960, end: 1200 });
    assert.deepEqual(minutes("Godzina: info bliżej terminu", updates.slice(1)), { start: 1260, end: 1380 });
  });

  it("folds long lines at 75 bytes without splitting characters", () => {
    const title = "Zażółć gęślą jaźń ".repeat(10).trim();
    const text = buildCalendar(
      [{ id: "forum-event-1", title, startsAt: "2027-01-01T19:00:00+01:00" }],
      generatedAt,
    );
    for (const line of text.split("\r\n")) {
      assert.ok(Buffer.byteLength(line) <= 75, line);
    }
    assert.ok(text.replaceAll("\r\n ", "").includes(`SUMMARY:${title}\r\n`));
  });

  it("skips entries without an id, title or date", () => {
    const text = buildCalendar(
      [
        { id: "inne", title: "A", startsAt: "2027-01-01T19:00:00+01:00" },
        { id: "forum-event-2", title: "", startsAt: "2027-01-01T19:00:00+01:00" },
        { id: "forum-event-3", title: "B", startsAt: "kiedyś" },
      ],
      generatedAt,
    );
    assert.doesNotMatch(text, /VEVENT/);
  });
});
