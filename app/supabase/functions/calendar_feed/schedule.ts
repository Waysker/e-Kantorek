// The "godzinówka" of a forum thread: lines with times, like
// "16:00 - zbiórka w kotłowni", "wyjazd koło 18" or "18-19 - start".

// With minutes, anywhere in a line. A dot counts only before 00/15/30/45, so
// that dates ("04.12") are not times.
const CLOCK = String.raw`(?<![\d.:])([01]?\d|2[0-3])(?::([0-5]\d)|\.(00|15|30|45))(?![\d]|[.:]\d)`;
const CLOCK_TIMES = new RegExp(CLOCK + String.raw`(?:\s*[-–—]\s*` + CLOCK + ")?", "g");
// A bare hour ("koło 18", "18-19") is a time only after a word like that, or at
// the start of a line, or under "Godzina:" — and never before a unit.
const HOUR = String.raw`([5-9]|1\d|2[0-3])(?![\d:]|\.\d)`;
const NOT_A_COUNT = String.raw`(?!\s*(?:[-–—]\s*\d+\s*)?(?:min|sek|osób|osoby|zł|%|utwor|marsz|metr|km))`;
const CUED_HOUR = new RegExp(
  String.raw`(?<![\p{L}])(?:ok\.?|około|koło|o|od|godz\.?|godzinie|godzina:?)\s*\(?\s*` +
    HOUR + NOT_A_COUNT + String.raw`(?:\s*[-–—]\s*` + HOUR + ")?",
  "giu",
);
const LEADING_RANGE = new RegExp(String.raw`^` + HOUR + String.raw`\s*[-–—]\s*` + HOUR + NOT_A_COUNT, "i");
// Bare hours also need the line to be about doing something at that time.
const ABOUT_TIME = /godz|wyjazd|odjazd|wyjście|wychodz|zbiórk|start|koncert|próba|pakow|soundcheck|początek|wieczor/i;
const HOUR_LABEL = /^godzin[ay]\s*:\s*/i;
const NEXT_LABEL = /^(termin|miejsce|lokalizacja|dress ?code|setlista|repertuar|program)\b/i;
// The last entry is usually the concert starting; assume it takes this long.
const AFTER_LAST_MINUTES = 120;
const MAX_NOTE_LINES = 12;

export type Schedule = {
  /** Minutes from local midnight of the event day; null = no schedule. */
  minutes: { start: number; end: number } | null;
  /** The lines the hours come from, or what the thread says under "Godzina:". */
  note: string;
};

type Entry = { line: string; start: number; end: number };

function linesOf(text: unknown): string[] {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

// [start, end of an explicit range or null] for every time written in a line.
function timesIn(line: string): Array<[number, number | null]> {
  const clock = [...line.matchAll(CLOCK_TIMES)].map((m): [number, number | null] => [
    Number(m[1]) * 60 + Number(m[2] ?? m[3]),
    m[4] ? Number(m[4]) * 60 + Number(m[5] ?? m[6]) : null,
  ]);
  if (clock.length || !ABOUT_TIME.test(line)) {
    return clock;
  }
  const text = line.replace(HOUR_LABEL, "");
  const range = LEADING_RANGE.exec(text);
  const found = range ? [range] : [...line.matchAll(CUED_HOUR)];
  // "18-19 - start" is a window for the start, so the end comes after it.
  const isStart = /start|początek/i.test(line);
  return found.flatMap((m): Array<[number, number | null]> => {
    const from = Number(m[1]) * 60;
    if (!m[2]) {
      return [[from, null]];
    }
    const to = Number(m[2]) * 60;
    return isStart ? [[from, null], [to, null]] : [[from, to]];
  });
}

function readTimes(lines: string[]): Entry[] {
  const found: Entry[] = [];
  for (const line of lines) {
    for (let [start, end] of timesIn(line)) {
      // "01:00" after an evening entry is the following night.
      if (start < 5 * 60 && found.some((entry) => entry.start >= 12 * 60)) {
        start += 24 * 60;
      }
      while (end !== null && end <= start) {
        end += 24 * 60;
      }
      found.push({ line, start, end: end ?? start + AFTER_LAST_MINUTES });
    }
  }
  return found;
}

// The lines under "Godzina:", up to the next label of the thread template.
function hourBlock(lines: string[]): string[] {
  const from = lines.findIndex((line) => HOUR_LABEL.test(line));
  if (from < 0) {
    return [];
  }
  const rest = lines.slice(from + 1);
  const to = rest.findIndex((line) => NEXT_LABEL.test(line));
  const inline = lines[from].replace(HOUR_LABEL, "");
  return [inline, ...(to < 0 ? rest : rest.slice(0, to))].filter(Boolean).slice(0, MAX_NOTE_LINES);
}

/**
 * A schedule from a later post by the thread's author wins over the opening
 * post. A single passing time there counts only when the thread has no other.
 */
export function findSchedule(description: unknown, updates: unknown): Schedule {
  const later = (Array.isArray(updates) ? (updates as Array<{ createdAt?: unknown; body?: unknown }>) : [])
    .slice()
    .sort((a, b) => String(b?.createdAt ?? "").localeCompare(String(a?.createdAt ?? "")))
    .map((update) => linesOf(update?.body))
    .filter((lines) => readTimes(lines).length > 0);
  const opening = linesOf(description);
  const lines =
    later.find((l) => readTimes(l).length >= 2 || l.some((line) => HOUR_LABEL.test(line))) ??
    (readTimes(opening).length ? opening : (later[0] ?? opening));
  const times = readTimes(lines);
  const block = hourBlock(lines);
  const timed = [...new Set(times.map((entry) => entry.line))].slice(0, MAX_NOTE_LINES);
  const note = (block.length ? block : timed).join("\n");
  if (times.length === 0) {
    return { minutes: null, note };
  }
  return {
    minutes: {
      start: Math.min(...times.map((entry) => entry.start)),
      end: Math.max(...times.map((entry) => entry.end)),
    },
    note,
  };
}
