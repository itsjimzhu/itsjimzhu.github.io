/**
 * Saving algorithms from a checked sheet. Existing algorithms are never changed, except that
 * a built-in one that is in the sheet too is marked as the user's own.
 */
import type { CellResult, SheetCell, SheetReport } from "../algs/sheet";
import type { KPuzzle } from "../cube/state";
import { allAlgorithms, buildAlgorithm, listAlgorithms, repeatOf, timeAfter, toRow } from "./algorithms";
import { caseOf } from "./cases";
import { resultOf } from "./check";
import { transact } from "./database";
import type { Algorithm } from "./types";

/** Something for `saveSheet`. */
export interface SheetItem {
  cell: SheetCell;
  algorithm: Algorithm;
}

export interface SheetAddition extends SheetItem {
  /** Different algorithms already saved for the case. They stay, and so does the main one. */
  alongside: Algorithm[];
  /** It becomes the main one for the case, because there is none yet. */
  becomesMain: boolean;
}

/** An algorithm that the sheet has twice for the same case. It is saved once. */
export interface SheetRepeat {
  cell: SheetCell;
  /** Where it was first. */
  of: SheetCell;
}

export interface SheetRefusal {
  cell: SheetCell;
  reason: Exclude<CellResult["status"], "right" | "blank"> | "too-long";
  /** Plain English. */
  message: string;
}

export interface SheetPreview {
  additions: SheetAddition[];
  /** Already here as built-in ones. Saving marks them as the user's, so that they stay when the set is removed. */
  builtIn: SheetItem[];
  /** Already saved for the case, as the user's own. */
  unchanged: SheetCell[];
  /** The same as an earlier cell in `additions` or `builtIn`. */
  repeated: SheetRepeat[];
  refused: SheetRefusal[];
  /**
   * Cells above, new or unchanged, whose algorithm leaves the whole cube turned. They can
   * be saved, but warn the user: the next pair is misjudged unless they turn back.
   */
  endsTurned: SheetCell[];
  /** Legal pairs whose cell is blank. */
  missing: number;
  /** Both from the report. */
  headingProblems: string[];
  looksSwapped: boolean;
}

function refusal(cell: SheetCell): string {
  const { pair, result } = cell;
  const wanted = pair ? caseOf(pair) : "its pair";
  switch (result.status) {
    case "inverse":
      return `This does the inverse of ${wanted}.`;
    case "other-pair":
      return `This does ${caseOf(result.does)}, not ${wanted}.`;
    case "not-a-3-cycle":
      return `This does something other than one 3-cycle through the buffer, not ${wanted}.`;
    case "unreadable":
      return result.problem.message;
    default:
      return "This cell should be blank, because its headings do not make a pair.";
  }
}

/** Saves nothing. */
export async function previewSheet(db: IDBDatabase, cube: KPuzzle, report: SheetReport): Promise<SheetPreview> {
  const { headingProblems, looksSwapped } = report;
  const preview: SheetPreview = {
    additions: [], builtIn: [], unchanged: [], repeated: [], refused: [], endsTurned: [], missing: 0, headingProblems, looksSwapped,
  };
  const saved = await listAlgorithms(db);
  const mains = new Set(saved.filter(({ isMain }) => isMain).map((algorithm) => algorithm.case));

  for (const cell of report.cells) {
    const { pair, result } = cell;
    if (result.status === "blank") {
      if (result.missing) preview.missing++;
    } else if (result.status !== "right" || !pair) {
      const reason = result.status === "right" ? "unreadable" : result.status;
      preview.refused.push({ cell, reason, message: refusal(cell) });
    } else {
      const name = caseOf(pair);
      const built = resultOf(() => buildAlgorithm(cube, { source: "sheet", case: name, text: result.alg.text }));
      if (!built.ok) {
        // The sheet has checked the rest, so only the length can be wrong.
        preview.refused.push({ cell, reason: "too-long", message: "This is too long to save." });
        continue;
      }
      if (cell.endsTurned) preview.endsTurned.push(cell);
      const items: SheetItem[] = [...preview.additions, ...preview.builtIn];
      const first = repeatOf(built.value, items.map(({ algorithm }) => algorithm));
      const copy = repeatOf(built.value, saved);
      if (copy && copy.source !== "built-in") preview.unchanged.push(cell);
      else if (first) preview.repeated.push({ cell, of: items.find(({ algorithm }) => algorithm === first)!.cell });
      else if (copy) preview.builtIn.push({ cell, algorithm: built.value });
      else {
        const alongside = saved.filter((other) => other.case === name);
        // As `saveSheet` does it.
        preview.additions.push({ cell, algorithm: built.value, alongside, becomesMain: !mains.has(name) });
        mains.add(name);
      }
    }
  }
  return preview;
}

/** Everything in a preview that `saveSheet` can save, in the order of the sheet. The first new one for a pair can become its main one. */
export const sheetItems = ({ additions, builtIn }: SheetPreview): SheetItem[] =>
  [...additions, ...builtIn].sort((a, b) => a.cell.row - b.cell.row || a.cell.column - b.cell.column);

export interface SheetSaved {
  added: Algorithm[];
  /** Built-in ones that are now marked as the user's. The rest of them is as before. */
  marked: Algorithm[];
}

/**
 * Saves these from a preview in one transaction. Compares them with what is saved now, in
 * case that has changed since.
 */
export async function saveSheet(db: IDBDatabase, items: readonly Pick<SheetItem, "algorithm">[]): Promise<SheetSaved> {
  return transact(db, "readwrite", ["algorithms"], async (tx) => {
    let saved = await allAlgorithms(tx);
    const mains = new Set(saved.filter(({ isMain }) => isMain).map((algorithm) => algorithm.case));
    const done: SheetSaved = { added: [], marked: [] };
    for (const { algorithm } of items) {
      const copy = repeatOf(algorithm, saved) ?? saved.find(({ id }) => id === algorithm.id);
      if (copy && copy.source !== "built-in") continue;
      const createdAt = timeAfter(saved.filter((other) => other.case === algorithm.case));
      // One that is here keeps its id, because attempts name it, and stays the main one or not.
      const row: Algorithm = copy ? { ...copy, source: "sheet", createdAt } : { ...algorithm, isMain: !mains.has(algorithm.case), createdAt };
      if (row.isMain) mains.add(row.case);
      saved = [...saved.filter((other) => other !== copy), row];
      (copy ? done.marked : done.added).push(row);
      tx.objectStore("algorithms").put(toRow(row));
    }
    return done;
  });
}
