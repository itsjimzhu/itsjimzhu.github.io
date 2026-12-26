/**
 * Checks a sheet of algorithms against the pair each cell is for. It only reports: it
 * never changes, swaps or repairs anything.
 *
 * Layout: the column is the first target and the row is the second. Headings are
 * sticker names, letters, or both, in up to two rows and two columns:
 *
 *   UFR>x>y |   | UBL | UBR          | A | B
 *           |   | A   | B     or   A |   | alg
 *   UBL     | A |     | alg        B |   |
 *
 * No hold is needed: the algorithms and the pairs are both as the person sees them,
 * so turning the whole cube changes both alike.
 */
import type { KPuzzle } from "cubing/kpuzzle";
import { readCsv } from "./csv";
import { algEffect } from "./effect";
import type { Lettering } from "./lettering";
import { parseAlg, type NotationProblem, type ParsedAlg } from "./notation";
import { isLegalPair, namePair, type Pair } from "./pairs";
import { findSticker, sticker, stickerName, type PieceKind } from "./stickers";

export type CellResult =
  | { status: "right"; alg: ParsedAlg }
  /** Does the pair with its letters the other way round. */
  | { status: "inverse"; alg: ParsedAlg }
  | { status: "other-pair"; alg: ParsedAlg; does: Pair }
  /** Does something other than one 3-cycle through the buffer. */
  | { status: "not-a-3-cycle"; alg: ParsedAlg }
  /** The algorithm or the cell's heading cannot be read. */
  | { status: "unreadable"; problem: NotationProblem | { code: "heading"; message: string } }
  /** Has text, but its headings share a piece with each other or the buffer, so no pair exists. */
  | { status: "same-piece" }
  /** `missing` is true if the pair is legal, so an algorithm could go here. */
  | { status: "blank"; missing: boolean };

export interface SheetCell {
  /** Counted from 1, as a spreadsheet shows them. */
  row: number;
  column: number;
  text: string;
  /** Null if a heading cannot be read. */
  pair: Pair | null;
  result: CellResult;
}

export interface SheetReport {
  cells: SheetCell[];
  /** Plain-English problems with the headings. */
  headingProblems: string[];
  /** Most algorithms do the inverse of their pair, so rows and columns are probably swapped. */
  looksSwapped: boolean;
}

export type SheetResult = { ok: true; report: SheetReport } | { ok: false; message: string };

/** Fewer inverses than this say nothing about the whole sheet. */
const MIN_INVERSES_TO_LOOK_SWAPPED = 3;

export interface SheetOptions {
  buffer: string;
  lettering: Lettering;
}

/** Never throws for a bad sheet. */
export function checkSheet(cube: KPuzzle, csv: string, { buffer, lettering }: SheetOptions): SheetResult {
  const read = readCsv(csv);
  if (!read.ok) return read;
  const { rows } = read;
  const { kind } = sticker(buffer);
  const start = stickerName(sticker(buffer));
  const textAt = (row: number, column: number) => (rows[row]?.[column] ?? "").trim();
  const width = Math.max(0, ...rows.map((row) => row.length));

  // With two heading rows and columns, the cells where the second of each meets the first are blank.
  const headingRows = textAt(1, 0) ? 1 : 2;
  const headingColumns = textAt(0, 1) ? 1 : 2;

  const headingProblems: string[] = [];
  const label = findSticker(textAt(0, 0).split(">")[0].trim().toUpperCase());
  if (label && stickerName(label) !== start) {
    headingProblems.push(`The sheet's corner says its buffer is ${stickerName(label)}, not ${start}.`);
  }

  const readHeading = (where: string, texts: string[], hasAlgs: boolean): string | null => {
    const given = texts.filter(Boolean);
    const names = given.map((text) => headingSticker(text, kind, lettering));
    // A sticker name is more certain than a letter, which depends on the scheme.
    const best = names.find((name, i) => name && given[i].length > 1) ?? names.find(Boolean) ?? null;
    if (!given.length && hasAlgs) headingProblems.push(`${where} has algorithms but no heading.`);
    given.forEach((text, i) => {
      const shown = text.slice(0, 20);
      if (!names[i]) headingProblems.push(`${where}: "${shown}" is not a ${kind} sticker or letter.`);
      else if (names[i] !== best) headingProblems.push(`${where}: "${shown}" means ${names[i]}, but the other heading says ${best}.`);
    });
    return best;
  };

  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
  const bodyRows = range(headingRows, rows.length);
  const bodyColumns = range(headingColumns, width);

  const firsts = new Map<number, string | null>();
  for (const column of bodyColumns) {
    const texts = range(0, headingRows).map((row) => textAt(row, column));
    const hasAlgs = bodyRows.some((row) => textAt(row, column));
    firsts.set(column, readHeading(`Column ${column + 1}`, texts, hasAlgs));
  }
  const seconds = new Map<number, string | null>();
  for (const row of bodyRows) {
    const texts = range(0, headingColumns).map((column) => textAt(row, column));
    const hasAlgs = bodyColumns.some((column) => textAt(row, column));
    seconds.set(row, readHeading(`Row ${row + 1}`, texts, hasAlgs));
  }
  for (const [what, headings] of [["columns", firsts], ["rows", seconds]] as const) {
    const names = [...headings.values()].filter((name) => name !== null);
    if (!names.length) {
      return { ok: false, message: `None of the ${what} has a heading that is a ${kind} sticker or letter.` };
    }
    for (const name of new Set(names)) {
      const count = names.filter((other) => other === name).length;
      if (count > 1) headingProblems.push(`${count} ${what} are headed ${name}.`);
    }
  }

  const cells: SheetCell[] = [];
  for (const row of bodyRows) {
    for (const column of bodyColumns) {
      const text = textAt(row, column);
      const [first, second] = [firsts.get(column), seconds.get(row)];
      const pair = first && second ? { buffer: start, first, second } : null;
      if (pair || text) cells.push({ row: row + 1, column: column + 1, text, pair, result: checkCell(cube, text, pair) });
    }
  }

  const count = (status: CellResult["status"]) => cells.filter(({ result }) => result.status === status).length;
  const inverses = count("inverse");
  const others = count("right") + count("other-pair") + count("not-a-3-cycle");
  const looksSwapped = inverses >= MIN_INVERSES_TO_LOOK_SWAPPED && inverses > others;
  return { ok: true, report: { cells, headingProblems, looksSwapped } };
}

function headingSticker(text: string, kind: PieceKind, lettering: Lettering): string | null {
  const found = findSticker(text.toUpperCase());
  if (found) return found.kind === kind ? stickerName(found) : null;
  return lettering.stickerFor(kind, text);
}

function checkCell(cube: KPuzzle, text: string, pair: Pair | null): CellResult {
  if (!pair) {
    return { status: "unreadable", problem: { code: "heading", message: "This cell's heading cannot be read." } };
  }
  const legal = isLegalPair(pair);
  if (!text) return { status: "blank", missing: legal };
  if (!legal) return { status: "same-piece" };

  const parsed = parseAlg(text);
  if (!parsed.ok) return { status: "unreadable", problem: parsed.problem };
  const { alg } = parsed;
  const does = namePair(cube, algEffect(cube, alg), pair.buffer);
  if (!does) return { status: "not-a-3-cycle", alg };
  if (does.first === pair.first && does.second === pair.second) return { status: "right", alg };
  if (does.first === pair.second && does.second === pair.first) return { status: "inverse", alg };
  return { status: "other-pair", alg, does };
}
