// iCalendar (RFC 5545) of the forum events. No Deno APIs, so
// scripts/calendar-feed.test.mjs runs it in Node.

export type FeedEvent = { id?: unknown; title?: unknown; startsAt?: unknown; venue?: unknown };

// The forum gives a start only (19:00 when the thread has no "godzina:"), so every
// event gets the same assumed length.
export const EVENT_HOURS = 3;
const FORUM_EVENT_ID = /^forum-event-\d+$/;

function clean(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

// Same rule as the app (utils/format.ts): forum titles lose their date prefix.
function stripTitleDatePrefix(title: string): string {
  const stripped = title.replace(/^\s*\d{4}[./-]\d{1,2}[./-]\d{1,2}[\s:.\-–—]*/, "").trim();
  return stripped.length > 0 ? stripped : title;
}

function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,");
}

// Lines longer than 75 bytes continue on the next line after a space; a
// multi-byte character is never split.
function fold(line: string): string {
  const encoder = new TextEncoder();
  let out = "";
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      out += "\r\n ";
      size = 1;
    }
    out += char;
    size += bytes;
  }
  return out;
}

function utc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** Titles, times and places only: no names, replies or descriptions leave the app. */
export function buildCalendar(events: FeedEvent[], generatedAt: Date): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//e-Kantorek//calendar_feed//PL",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:e-Kantorek",
  ];
  for (const event of events) {
    const id = clean(event.id);
    const title = clean(event.title);
    const start = new Date(clean(event.startsAt));
    if (!FORUM_EVENT_ID.test(id) || !title || !Number.isFinite(start.getTime())) {
      continue;
    }
    const venue = clean(event.venue);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${id}@e-kantorek`,
      `DTSTAMP:${utc(generatedAt)}`,
      `DTSTART:${utc(start)}`,
      `DTEND:${utc(new Date(start.getTime() + EVENT_HOURS * 3_600_000))}`,
      `SUMMARY:${escapeText(stripTitleDatePrefix(title))}`,
      ...(venue ? [`LOCATION:${escapeText(venue)}`] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
