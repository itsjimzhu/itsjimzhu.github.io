/** Reads CSV text strictly: misplaced quotes could shift every later cell, so they are refused. */

export const MAX_CSV_LENGTH = 200_000;
/** A full sheet is 26 by 26. */
export const MAX_CSV_LINES = 40;

export type CsvResult = { ok: true; rows: string[][] } | { ok: false; message: string };

/** One cell, quoted or not. Quotes inside a quoted cell are doubled. */
const CELL = /"([^"]*(?:""[^"]*)*)"|([^",\r\n]*)/y;
const BREAK = /,|\r\n|\n|\r/y;

/** Drops empty cells at the end of each row and empty rows at the end, then checks the size. */
export function readCsv(source: string): CsvResult {
  if (source.length > MAX_CSV_LENGTH) {
    return { ok: false, message: `The sheet is longer than ${MAX_CSV_LENGTH} characters.` };
  }
  const text = source.replace(/^\uFEFF/, "");
  const rows: string[][] = [[]];
  let at = 0;
  for (;;) {
    CELL.lastIndex = at;
    const [whole, quoted, plain] = CELL.exec(text)!;
    rows[rows.length - 1].push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    at += whole.length;
    if (at === text.length) break;

    BREAK.lastIndex = at;
    const next = BREAK.exec(text)?.[0];
    if (!next) return { ok: false, message: `Row ${rows.length} has a quote mark that is out of place or never closed.` };
    at += next.length;
    if (next !== ",") rows.push([]);
  }

  for (const row of rows) while (row.length && !row[row.length - 1].trim()) row.pop();
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  if (rows.length > MAX_CSV_LINES || rows.some((row) => row.length > MAX_CSV_LINES)) {
    return { ok: false, message: `The sheet has more than ${MAX_CSV_LINES} rows or columns.` };
  }
  return { ok: true, rows };
}
