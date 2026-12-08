// The iCalendar text of calendar_feed: times in UTC, escaped and folded lines,
// nothing but title, time and place.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildCalendar } from "../supabase/functions/calendar_feed/ical.ts";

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
        },
      ],
      generatedAt,
    );
    assert.match(text, /^BEGIN:VCALENDAR\r\n/);
    assert.match(text, /\r\nUID:forum-event-1129@e-kantorek\r\n/);
    assert.match(text, /\r\nDTSTART:20270530T170000Z\r\nDTEND:20270530T200000Z\r\n/);
    assert.match(text, /\r\nSUMMARY:Koncert\\, urodzinowy\\; finał\r\n/);
    assert.match(text, /\r\nLOCATION:Klub Studio\r\n/);
    assert.doesNotMatch(text, /publikujemy/);
    assert.match(text, /END:VCALENDAR\r\n$/);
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
