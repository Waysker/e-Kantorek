// Which database row is which sheet column. A column letter is not an identity:
// inserting a column shifts every event to its right, and app entries, forum
// links and "nie licz do bazy" are all tied to event_id. So an event is
// recognised by date and title first, and by its cell only to follow a rename or
// a date correction.

const titleKey = (title) =>
  String(title ?? "")
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\d{1,4}([./-]\d{1,2}){1,2}/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const stems = (title) => new Set(titleKey(title).split(" ").filter((word) => word.length >= 4).map((word) => word.slice(0, 4)));

const sharesStem = (left, right) => {
  const other = stems(right);
  return [...stems(left)].some((stem) => other.has(stem));
};

const cellKey = (row) =>
  row.source_column ? `${row.source_sheet_id}|${row.source_gid}|${row.source_column}` : null;

/**
 * @param incoming events parsed from the sheet (event_id is the parser's guess)
 * @param existing every row of public.events
 * @returns idMap: parser id -> id to write (same order as incoming);
 *   releaseCellIds: rows whose source_column must be cleared before the upsert
 *   (the cell index is unique); displacedIds: the subset no longer in the sheet,
 *   whose reference entries are stale.
 */
export function matchSheetEvents(incoming, existing) {
  const matches = new Array(incoming.length).fill(null);
  const claimed = new Set();

  const sameSheet = (row, event) => row.source_sheet_id === event.source_sheet_id;
  const sameDate = (row, event) => row.event_date === event.event_date;
  const sameTitle = (row, event) => titleKey(row.title) === titleKey(event.title);
  const sameCell = (row, event) => cellKey(row) !== null && cellKey(row) === cellKey(event);

  const pass = (accepts, prefer = () => 0) => {
    incoming.forEach((event, index) => {
      if (matches[index]) return;
      const [best] = existing
        .filter((row) => !claimed.has(row.event_id) && sameSheet(row, event) && accepts(row, event))
        .sort((left, right) => prefer(right, event) - prefer(left, event));
      if (best) {
        matches[index] = best;
        claimed.add(best.event_id);
      }
    });
  };

  pass((row, event) => sameCell(row, event) && sameDate(row, event) && sameTitle(row, event));
  // Moved column, or an event the app created before the sheet had its column.
  pass((row, event) => sameDate(row, event) && sameTitle(row, event), (row) => (row.source_column ? 1 : 0));
  pass((row, event) => sameCell(row, event) && sameDate(row, event)); // renamed
  pass((row, event) => sameCell(row, event) && sameTitle(row, event)); // date corrected
  // App-created event whose forum title differs from the sheet header.
  pass(
    (row, event) =>
      !row.source_column &&
      sameDate(row, event) &&
      sharesStem(row.title, event.title) &&
      incoming.filter((other) => sameDate(row, other) && sharesStem(row.title, other.title)).length === 1,
  );

  const usedIds = new Set(existing.map((row) => row.event_id));
  const idMap = new Map();
  incoming.forEach((event, index) => {
    let id = matches[index]?.event_id;
    if (!id) {
      id = event.event_id;
      for (let suffix = 2; usedIds.has(id); suffix += 1) {
        id = `${event.event_id}-${suffix}`;
      }
      usedIds.add(id);
    }
    idMap.set(event.event_id, id);
  });

  const incomingCellById = new Map(incoming.map((event) => [idMap.get(event.event_id), cellKey(event)]));
  const takenCells = new Set(incoming.map(cellKey));
  const releaseCellIds = [];
  const displacedIds = [];
  for (const row of existing) {
    const cell = cellKey(row);
    if (!cell) continue;
    if (incomingCellById.has(row.event_id)) {
      if (incomingCellById.get(row.event_id) !== cell) releaseCellIds.push(row.event_id);
    } else if (takenCells.has(cell)) {
      releaseCellIds.push(row.event_id);
      displacedIds.push(row.event_id);
    }
  }

  return { idMap, releaseCellIds, displacedIds };
}
