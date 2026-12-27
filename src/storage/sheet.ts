/** Saving algorithms from a checked sheet. Existing algorithms are never changed. */
import type { CellResult, SheetCell, SheetReport } from "../algs/sheet";
import type { KPuzzle } from "../cube/state";
import { allAlgorithms, buildAlgorithm, listAlgorithms, repeatOf, toRow } from "./algorithms";
import { caseOf } from "./cases";
import { resultOf } from "./check";
import { transact } from "./database";
import type { Algorithm } from "./types";

export interface SheetAddition {
  cell: SheetCell;
  algorithm: Algorithm;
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
  /** Already saved for the case. */
  unchanged: SheetCell[];
  /** Not saved yet, but the same as an earlier cell. */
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
    additions: [], unchanged: [], repeated: [], refused: [], endsTurned: [], missing: 0, headingProblems, looksSwapped,
  };
  const saved = await listAlgorithms(db);
  const mains = new Set(saved.filter(({ isMain }) => isMain).map((algorithm) => algorithm.case));
  const createdAt = new Date().toISOString();

  for (const cell of report.cells) {
    const { pair, result } = cell;
    if (result.status === "blank") {
      if (result.missing) preview.missing++;
    } else if (result.status !== "right" || !pair) {
      const reason = result.status === "right" ? "unreadable" : result.status;
      preview.refused.push({ cell, reason, message: refusal(cell) });
    } else {
      const name = caseOf(pair);
      const built = resultOf(() => buildAlgorithm(cube, { source: "sheet", case: name, text: result.alg.text }, createdAt));
      if (!built.ok) {
        // The sheet has checked the rest, so only the length can be wrong.
        preview.refused.push({ cell, reason: "too-long", message: "This is too long to save." });
        continue;
      }
      if (cell.endsTurned) preview.endsTurned.push(cell);
      const first = repeatOf(built.value, preview.additions.map(({ algorithm }) => algorithm));
      if (repeatOf(built.value, saved)) preview.unchanged.push(cell);
      else if (first) preview.repeated.push({ cell, of: preview.additions.find(({ algorithm }) => algorithm === first)!.cell });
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

/**
 * Saves the additions from a preview, or some of them, in one transaction. Compares them
 * with what is saved now, in case that has changed since. Returns the ones it added.
 */
export async function saveSheet(db: IDBDatabase, additions: readonly SheetAddition[]): Promise<Algorithm[]> {
  return transact(db, "readwrite", ["algorithms"], async (tx) => {
    const saved = await allAlgorithms(tx);
    const mains = new Set(saved.filter(({ isMain }) => isMain).map((algorithm) => algorithm.case));
    const added: Algorithm[] = [];
    for (const { algorithm } of additions) {
      if (repeatOf(algorithm, saved) || saved.some(({ id }) => id === algorithm.id)) continue;
      const row = { ...algorithm, isMain: !mains.has(algorithm.case) };
      mains.add(row.case);
      saved.push(row);
      added.push(row);
      tx.objectStore("algorithms").put(toRow(row));
    }
    return added;
  });
}
