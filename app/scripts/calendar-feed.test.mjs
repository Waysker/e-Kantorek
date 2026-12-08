// The iCalendar text of calendar_feed: hours from the thread's schedule (else
// all day), escaped and folded lines, nothing else from the thread.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildCalendar } from "../supabase/functions/calendar_feed/ical.ts";
import { findSchedule } from "../supabase/functions/calendar_feed/schedule.ts";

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
          description: "Opis, tego nie publikujemy.\n18:00 - zbiórka\n19:00 - koncert\nDresscode: mundury",
        },
      ],
      generatedAt,
    );
    assert.match(text, /^BEGIN:VCALENDAR\r\n/);
    assert.match(text, /\r\nUID:forum-event-1129@e-kantorek\r\n/);
    assert.match(text, /\r\nDTSTART:20270530T160000Z\r\nDTEND:20270530T190000Z\r\n/);
    assert.match(text, /\r\nDESCRIPTION:18:00 - zbiórka\\n19:00 - koncert\r\n/);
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
    assert.match(text, /\r\nDESCRIPTION:info bliżej terminu\r\n/);
  });

  it("reads the schedule lines, not dates or hours without minutes", () => {
    const minutes = (description) => findSchedule(description).minutes;
    const hm = (h, m = 0) => h * 60 + m;
    assert.deepEqual(minutes("Godzina:\n10:30 - pakujemy\n17:00 - koncert"), { start: hm(10, 30), end: hm(19) });
    assert.deepEqual(minutes("Wyjazd koło 18\nok. 20:00 start koncertu"), { start: hm(20), end: hm(22) });
    assert.deepEqual(minutes("Godzina: 18.00-20.30"), { start: hm(18), end: hm(20, 30) });
    assert.deepEqual(minutes("22:00 - start\n01:00 - powrót"), { start: hm(22), end: hm(27) });
    assert.equal(minutes("04.12 - próba\n18-19 - start (do ustalenia)\nGodzina: wieczorne (ok. 21)"), null);
  });

  it("prefers a schedule added in a later post, not a single mention", () => {
    const updates = [
      { createdAt: "2027-01-02T10:00:00Z", body: "Godzinówka:\n16:00 - zbiórka\n18:00 - koncert" },
      { createdAt: "2027-01-03T10:00:00Z", body: "21:00 - tyle mamy salę" },
    ];
    assert.deepEqual(findSchedule("Godzina: info bliżej terminu", updates).minutes, { start: 960, end: 1200 });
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
