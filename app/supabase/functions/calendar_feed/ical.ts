// iCalendar (RFC 5545) of the forum events. No Deno APIs, so
// scripts/calendar-feed.test.mjs runs it in Node.
import { findSchedule } from "./schedule.ts";

export type FeedEvent = {
  id?: unknown;
  title?: unknown;
  startsAt?: unknown;
  venue?: unknown;
  description?: unknown;
  updates?: unknown;
};

const FORUM_EVENT_ID = /^forum-event-\d+$/;
// "2026-12-11T19:00:00+01:00": the day and the Warsaw offset. The hour is not
// used, because the sync puts 19:00 there when the thread names none.
const STARTS_AT = /^(\d{4}-\d{2}-\d{2})T[\d:.]+(Z|[+-]\d{2}:\d{2})$/;

function clean(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

// Same rule as the app (utils/format.ts): forum titles lose their date prefix.
function stripTitleDatePrefix(title: string): string {
  const stripped = title.replace(/^\s*\d{4}[./-]\d{1,2}[./-]\d{1,2}[\s:.\-–—]*/, "").trim();
  return stripped.length > 0 ? stripped : title;
}

function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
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

// Timed when the thread has a schedule, otherwise the whole day.
function whenLines(day: string, offset: string, minutes: { start: number; end: number } | null): string[] {
  if (!minutes) {
    const next = new Date(`${day}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return [
      `DTSTART;VALUE=DATE:${day.replace(/-/g, "")}`,
      `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, "")}`,
    ];
  }
  const midnight = new Date(`${day}T00:00:00${offset}`).getTime();
  return [
    `DTSTART:${utc(new Date(midnight + minutes.start * 60_000))}`,
    `DTEND:${utc(new Date(midnight + minutes.end * 60_000))}`,
  ];
}

const MAX_DESCRIPTION = 4000;

// The thread as its author wrote it: the opening post and later posts, oldest
// first. No author names and no replies of others (the sync keeps neither here).
function threadText(description: unknown, updates: unknown): string {
  const later = (Array.isArray(updates) ? (updates as Array<{ createdAt?: unknown; body?: unknown }>) : [])
    .slice()
    .sort((a, b) => String(a?.createdAt ?? "").localeCompare(String(b?.createdAt ?? "")));
  return [description, ...later.map((update) => update?.body)]
    .map((text) => String(text ?? "").trim())
    .filter(Boolean)
    .join("\n\n")
    .slice(0, MAX_DESCRIPTION);
}

/** Title, day, hours, place and the thread author's text. */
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
    const date = STARTS_AT.exec(clean(event.startsAt));
    if (!FORUM_EVENT_ID.test(id) || !title || !date) {
      continue;
    }
    const venue = clean(event.venue);
    const schedule = findSchedule(event.description, event.updates);
    const description = threadText(event.description, event.updates);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${id}@e-kantorek`,
      `DTSTAMP:${utc(generatedAt)}`,
      ...whenLines(date[1], date[2], schedule.minutes),
      `SUMMARY:${escapeText(stripTitleDatePrefix(title))}`,
      ...(venue ? [`LOCATION:${escapeText(venue)}`] : []),
      ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
