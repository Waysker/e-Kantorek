// The "godzinówka" of a forum thread: lines starting with a time, like
// "16:00 - zbiórka w kotłowni" or "ok. 20:00 start koncertu".

// A dot counts only before 00/15/30/45, so that dates ("04.12") are not times.
const TIME = String.raw`([01]?\d|2[0-3])(?::([0-5]\d)|\.(00|15|30|45))(?!\d)`;
const SCHEDULE_LINE = new RegExp(
  String.raw`^(?:(?:ok\.?|około|koło|od|godz\.?|godzina:?)\s*)*` + TIME + String.raw`(?:\s*[-–—]\s*` + TIME + ")?",
  "i",
);
const HOUR_LABEL = /^godzin[ay]\s*:\s*/i;
const NEXT_LABEL = /^(termin|miejsce|lokalizacja|dress ?code|setlista|repertuar|program)\b/i;
// The last entry is usually the concert starting; assume it takes this long.
const AFTER_LAST_MINUTES = 120;
const MAX_NOTE_LINES = 12;

export type Schedule = {
  /** Minutes from local midnight of the event day; null = no schedule. */
  minutes: { start: number; end: number } | null;
  /** What the thread says about the hour, for the event description. */
  note: string;
};

function linesOf(text: unknown): string[] {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function readTimes(lines: string[]) {
  const found: Array<{ line: string; start: number; end: number }> = [];
  for (const line of lines) {
    const match = SCHEDULE_LINE.exec(line);
    if (!match) {
      continue;
    }
    let start = Number(match[1]) * 60 + Number(match[2] ?? match[3]);
    // "01:00" after an evening entry is the following night.
    if (start < 5 * 60 && found.some((entry) => entry.start >= 12 * 60)) {
      start += 24 * 60;
    }
    let end = start + AFTER_LAST_MINUTES;
    if (match[4]) {
      end = Number(match[4]) * 60 + Number(match[5] ?? match[6]);
      while (end <= start) {
        end += 24 * 60;
      }
    }
    found.push({ line, start, end });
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
 * The newest later post by the thread's author with a schedule (two timed lines
 * or more, so a passing mention does not count) wins over the opening post.
 */
export function findSchedule(description: unknown, updates: unknown): Schedule {
  const newest = (Array.isArray(updates) ? (updates as Array<{ createdAt?: unknown; body?: unknown }>) : [])
    .slice()
    .sort((a, b) => String(b?.createdAt ?? "").localeCompare(String(a?.createdAt ?? "")))
    .map((update) => linesOf(update?.body))
    .find((lines) => readTimes(lines).length >= 2);
  const lines = newest ?? linesOf(description);
  const times = readTimes(lines);
  const block = hourBlock(lines);
  const note = (block.length ? block : times.map((entry) => entry.line).slice(0, MAX_NOTE_LINES)).join("\n");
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
