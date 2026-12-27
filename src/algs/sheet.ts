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
import { MAX_CSV_LENGTH, readCsv } from "./csv";
import { algOutcome } from "./effect";
import type { Lettering } from "./lettering";
import { UNEXPECTED_PROBLEM, parseAlg, type NotationProblem, type ParsedAlg } from "./notation";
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
  /**
   * True if the algorithm ends with the whole cube turned, as one ending in `x` does. It
   * can still be right, but the next pair will be misjudged unless the person turns back.
   */
  endsTurned: boolean;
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

/** Moves in the whole sheet, written out. That is about 70 for every cell of a 24 by 24 sheet. */
export const MAX_SHEET_MOVES = 40_000;

/** Headings are letters or sticker names. No 3-cycle can be written this short. */
const MAX_HEADING_LENGTH = 3;

export interface SheetOptions {
  buffer: string;
  lettering: Lettering;
}

/** Never throws for a bad sheet. Throws if `buffer` is not a sticker name. */
export function checkSheet(cube: KPuzzle, csv: string, options: SheetOptions): SheetResult {
  const result = readSheet(cube, csv, options);
  const separator = !result.ok && csv.length <= MAX_CSV_LENGTH && otherSeparator(csv);
  if (!separator) return result;
  return { ok: false, message: `This sheet seems to have ${separator} between its cells. Save it with commas instead.` };
}

/** Looks at the first line with anything in it, which holds headings and so has no algorithms. */
function otherSeparator(csv: string): "semicolons" | "tabs" | null {
  const line = csv.split(/[\r\n]+/).find((text) => /[^\s;,"]/.test(text)) ?? "";
  const count = (char: string) => line.split(char).length - 1;
  const [commas, semicolons, tabs] = [",", ";", "\t"].map(count);
  if (Math.max(semicolons, tabs) <= commas) return null;
  return semicolons >= tabs ? "semicolons" : "tabs";
}

function readSheet(cube: KPuzzle, csv: string, { buffer, lettering }: SheetOptions): SheetResult {
  const read = readCsv(csv);
  if (!read.ok) return read;
  const { rows } = read;
  const { kind } = sticker(buffer);
  const start = stickerName(sticker(buffer));
  const textAt = (row: number, column: number) => (rows[row]?.[column] ?? "").trim();
  const width = Math.max(0, ...rows.map((row) => row.length));

  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

  // The second row is headings only if its first cell is blank and most of the rest is
  // short. A blank first cell alone could be a missing heading beside algorithms. The
  // same goes for columns. Where the second row and column meet, neither can be judged.
  const areHeadings = (texts: string[]) => {
    const given = texts.filter(Boolean);
    return given.filter((text) => [...text].length <= MAX_HEADING_LENGTH).length > given.length / 2;
  };
  const from = textAt(1, 0) || textAt(0, 1) ? 1 : 2;
  const headingRows = !textAt(1, 0) && areHeadings(range(from, width).map((column) => textAt(1, column))) ? 2 : 1;
  const headingColumns = !textAt(0, 1) && areHeadings(range(from, rows.length).map((row) => textAt(row, 1))) ? 2 : 1;

  const headingProblems: string[] = [];
  if (headingRows === 2 && headingColumns === 2 && textAt(1, 1)) {
    headingProblems.push(`Row 2, column 2: "${textAt(1, 1).slice(0, 20)}" is in the corner between the headings, so it was not used.`);
  }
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
      // Without letters of his own, those beside the names say nothing.
      if (!names[i] && best && lettering.hasNames && [...text].length === 1) return;
      if (!names[i]) headingProblems.push(`${where}: "${shown}" is not a ${kind} sticker or letter.`);
      else if (names[i] !== best) headingProblems.push(`${where}: "${shown}" means ${names[i]}, but the other heading says ${best}.`);
    });
    return best;
  };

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
      const place = what === "columns" ? "row 1. Delete any title or blank rows above them." : "column A. Delete any title or blank columns before them.";
      const letters = lettering.hasNames ? " If the headings are letters, choose those letters under Settings first." : "";
      return { ok: false, message: `None of the ${what} has a heading that is a ${kind} sticker or letter. The headings must be in ${place}${letters}` };
    }
    for (const name of new Set(names)) {
      const count = names.filter((other) => other === name).length;
      if (count > 1) headingProblems.push(`${count} ${what} are headed ${name}.`);
    }
  }

  const cells: SheetCell[] = [];
  let moves = 0;
  for (const row of bodyRows) {
    for (const column of bodyColumns) {
      const text = textAt(row, column);
      const [first, second] = [firsts.get(column), seconds.get(row)];
      const pair = first && second ? { buffer: start, first, second } : null;
      if (!pair && !text) continue;
      const checked = checkCell(cube, text, pair);
      cells.push({ row: row + 1, column: column + 1, text, pair, ...checked });
      if ("alg" in checked.result) moves += checked.result.alg.moves.length;
      if (moves > MAX_SHEET_MOVES) {
        return { ok: false, message: `Written out in full, this sheet has more than ${MAX_SHEET_MOVES} moves.` };
      }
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

type Checked = Pick<SheetCell, "result" | "endsTurned">;

/** Never throws: one bad cell must not lose the report on all the others. */
function checkCell(cube: KPuzzle, text: string, pair: Pair | null): Checked {
  const unread = (result: CellResult): Checked => ({ result, endsTurned: false });
  if (!pair) {
    return unread({ status: "unreadable", problem: { code: "heading", message: "This cell's heading cannot be read." } });
  }
  const legal = isLegalPair(pair);
  if (!text) return unread({ status: "blank", missing: legal });
  if (!legal) return unread({ status: "same-piece" });

  const parsed = parseAlg(text);
  if (!parsed.ok) return unread({ status: "unreadable", problem: parsed.problem });
  try {
    const { effect, endsTurned } = algOutcome(cube, parsed.alg);
    return { result: judge(parsed.alg, namePair(cube, effect, pair.buffer), pair), endsTurned };
  } catch {
    return unread({ status: "unreadable", problem: UNEXPECTED_PROBLEM });
  }
}

function judge(alg: ParsedAlg, does: Pair | null, pair: Pair): CellResult {
  if (!does) return { status: "not-a-3-cycle", alg };
  if (does.first === pair.first && does.second === pair.second) return { status: "right", alg };
  if (does.first === pair.second && does.second === pair.first) return { status: "inverse", alg };
  return { status: "other-pair", alg, does };
}
