// Which forum threads are concerts, and what their titles are. Concert threads
// are titled "RRRR.MM.DD Nazwa".
import { load } from "cheerio";

export function normalizeWhitespace(value) {
  return value.replace(/\s+/g, " ").trim();
}

export function resolveUrl(baseUrl, value) {
  if (/^https?:\/\//i.test(value)) {
    return value;
  }

  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return new URL(value.replace(/^\//, ""), normalizedBase).toString();
}

/**
 * Oldest title year that is still imported: the previous one, so that December
 * concerts don't vanish on 1 January. Later years are always imported, because
 * next season's concerts are announced months ahead.
 */
export function defaultMinEventYear(now = new Date()) {
  const currentYear = Number.parseInt(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric" }).format(now),
    10,
  );
  return currentYear - 1;
}

// A thread page's <title> is the bare thread subject, which may itself contain " - ".
export function extractThreadTitle(html) {
  return normalizeWhitespace(load(html)("title").text());
}

// When the event starts: the "Godzina:" entry, otherwise the first line of the
// schedule ("10:00 - zbiórka w kotłowni"). null when the post names no time.
export function extractStartClock(description) {
  const match =
    /godzina:\s*(\d{1,2})(?:(?::|\.)?(\d{2}))?/i.exec(description) ??
    /^[ \t]*(?:ok\.?[ \t]*|godz\.?[ \t]*)?([01]?\d|2[0-3]):([0-5]\d)[ \t]*[-–—]/im.exec(description);
  return match ? { hour: Number.parseInt(match[1], 10), minute: Number.parseInt(match[2] ?? "0", 10) } : null;
}

function extractTitleYear(title) {
  const match = /^(\d{4})\./.exec(title);
  return match ? Number.parseInt(match[1], 10) : null;
}

export function discoverConcertThreads(html, baseUrl, { minEventYear, seenThreadIds = new Set() } = {}) {
  const $ = load(html);
  const threads = [];
  const elements = $('span[id^="tid_"] > a[href*="showthread.php?tid="], a[href*="showthread.php?tid="][title]');

  elements.each((_, element) => {
    const href = $(element).attr("href");
    if (!href) {
      return;
    }
    const resolved = resolveUrl(baseUrl, href);
    const url = new URL(resolved);
    const threadId = url.searchParams.get("tid");
    if (!threadId || seenThreadIds.has(threadId) || url.searchParams.has("pid")) {
      return;
    }
    const title = normalizeWhitespace($(element).attr("title") || $(element).text());
    const titleYear = extractTitleYear(title);
    if (titleYear === null || (typeof minEventYear === "number" && titleYear < minEventYear)) {
      return;
    }
    seenThreadIds.add(threadId);
    threads.push({ threadId, url: `${url.origin}${url.pathname}?tid=${threadId}`, title });
  });

  return threads;
}
