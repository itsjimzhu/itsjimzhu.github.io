/** Reading a sheet file, and sorting its cells into what will be saved and what needs a look. */
import { readCsv } from "../../algs/csv";
import { pairLetters, type Lettering } from "../../algs/lettering";
import type { SheetCell } from "../../algs/sheet";
import { findSticker, type PieceKind } from "../../algs/stickers";
import type { SheetPreview } from "../../storage/sheet";
import type { CellNote, SheetReportView } from "../libraryTypes";
import { wrongPair } from "./pairs";

/**
 * Why this is no CSV text at all, or null. Without this, a wrong kind of file gives a
 * message about headings, which does not help.
 */
export function wrongFile(text: string): string | null {
  if (text.startsWith("PK\u0003\u0004")) {
    return "This is a spreadsheet file, not CSV. In your spreadsheet, export or download the sheet as CSV, then choose that file.";
  }
  if (/^\uFEFF?\s*\{/.test(text)) return "This is not a sheet. To load a backup, use the Backup tab.";
  if (/[\u0000\uFFFD]/.test(text)) {
    return "This app cannot read all the characters in this file. In your spreadsheet, save the sheet as CSV UTF-8, then choose it again.";
  }
  if (!text.trim()) return "This file is empty. Export the sheet again, then choose it.";
  return null;
}

/** From the sticker names in the first two rows and columns. Null if they are only letters, or disagree. */
export function sheetKind(csv: string): PieceKind | null {
  const read = readCsv(csv);
  if (!read.ok) return null;
  const headings = read.rows.flatMap((row, i) => (i < 2 ? row : row.slice(0, 2)));
  const kinds = new Set(headings.map((text) => findSticker(text.split(">")[0].trim().toUpperCase())?.kind));
  if (kinds.has("corner") === kinds.has("edge")) return null;
  return kinds.has("corner") ? "corner" : "edge";
}

/** 1 is A, 26 is Z and 27 is AA. */
export function columnName(column: number): string {
  const before = Math.floor((column - 1) / 26);
  return (before ? columnName(before) : "") + String.fromCharCode(65 + ((column - 1) % 26));
}

export function sheetReport(preview: SheetPreview, lettering: Lettering): SheetReportView {
  const note = (cell: SheetCell, why: string | null = null): CellNote => ({
    cell: `${columnName(cell.column)}${cell.row}`,
    letters: cell.pair && pairLetters(lettering, cell.pair),
    text: cell.text,
    note: why,
  });
  const refused = (...reasons: SheetPreview["refused"][number]["reason"][]) =>
    preview.refused
      .filter(({ reason }) => reasons.includes(reason))
      .map(({ cell, message }) => {
        const { pair, result } = cell;
        if (!pair) return note(cell, message);
        if (result.status === "inverse") return note(cell, wrongPair(lettering, pair, { ...pair, first: pair.second, second: pair.first }));
        if (result.status === "other-pair") return note(cell, wrongPair(lettering, pair, result.does));
        if (result.status === "not-a-3-cycle") return note(cell, wrongPair(lettering, pair, null));
        if (result.status === "same-piece") return note(cell, "Two of these are on one piece, or on the buffer, so no pair exists.");
        return note(cell, message);
      });
  const newOnes = new Map<string, typeof preview.additions>();
  for (const addition of preview.additions) {
    const { case: name } = addition.algorithm;
    newOnes.set(name, [...(newOnes.get(name) ?? []), addition]);
  }
  const main = (is: boolean) => (is ? "This becomes the main one." : "This is saved next to the main one.");
  return {
    additions: preview.additions.length,
    beside: preview.additions.filter(({ alongside }) => alongside.length).map(({ cell, becomesMain }) => note(cell, becomesMain ? "This becomes the main one, because none was chosen." : null)),
    several: [...newOnes.values()]
      .filter((all) => all.length > 1 && !all[0].alongside.length)
      .flatMap((all) => all.map(({ cell, becomesMain }) => note(cell, main(becomesMain)))),
    turned: preview.endsTurned.map((cell) => note(cell)),
    inverse: refused("inverse"),
    otherPair: refused("other-pair"),
    notACycle: refused("not-a-3-cycle"),
    unreadable: refused("unreadable", "too-long"),
    samePiece: refused("same-piece"),
    alreadySaved: preview.unchanged.map((cell) => note(cell)),
    builtIn: preview.builtIn.map(({ cell }) => note(cell)),
    repeated: preview.repeated.map(({ cell, of }) => note(cell, `The same as in cell ${note(of).cell}.`)),
    blank: preview.missing,
    headingProblems: preview.headingProblems,
    looksSwapped: preview.looksSwapped,
  };
}
