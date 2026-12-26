/**
 * Attempts as a table: one row each, oldest first, in UTF-8. The JSON export is the full
 * record, and this is for looking at. It cannot be imported.
 *
 * - An empty cell means null. `moves` and `moveMs` are separated by spaces, and a missing
 *   time inside `moveMs` is the word null, so the two always have equal lengths.
 * - `pair` and `donePair` use the current lettering, in every row.
 * - A spreadsheet runs a cell that starts with =, +, - or @ as a formula. Such a cell gets
 *   a ' in front, and so does one that already starts with '. Only `pair` and `donePair`
 *   can start that way, if the lettering uses these characters. In Python:
 *
 *       rows = list(csv.DictReader(open("attempts.csv", encoding="utf-8", newline="")))
 *       pair = row["pair"][1:] if row["pair"].startswith("'") else row["pair"]
 *       moves = row["moves"].split()
 */
import { pairLetters, readLettering, type Lettering } from "../algs/lettering";
import { pairOf } from "./cases";
import { listAttempts, listSessions } from "./history";
import { readSettings } from "./settings";
import type { Attempt, Session, Settings } from "./types";

type Cell = string | number | boolean | null;

const COLUMNS: Record<string, (attempt: Attempt, session: Session | undefined, letters: (name: string | null) => string) => Cell> = {
  id: ({ id }) => id,
  sessionId: ({ sessionId }) => sessionId,
  cube: (_, session) => session?.cube ?? null,
  promptedAt: ({ promptedAt }) => promptedAt,
  case: (attempt) => attempt.case,
  pair: (attempt, _, letters) => letters(attempt.case),
  outcome: ({ outcome }) => outcome,
  recovered: ({ recovered }) => recovered,
  done: ({ done }) => done,
  donePair: ({ done }, _, letters) => letters(done),
  recallMs: ({ recallMs }) => recallMs,
  recallTiming: ({ recallTiming }) => recallTiming,
  executionMs: ({ executionMs }) => executionMs,
  moveTiming: ({ moveTiming }) => moveTiming,
  moves: ({ moves }) => moves.join(" "),
  moveMs: ({ moveMs }) => moveMs.map(String).join(" "),
  startFacelets: ({ startFacelets }) => startFacelets,
  holdTop: (_, session) => session?.settings.hold.top ?? null,
  holdFront: (_, session) => session?.settings.hold.front ?? null,
};

/** Includes tab, return and the wide forms, which some spreadsheets treat the same way. */
const RISKY_START = /^[=+\-@\t\r'\uFF1D\uFF0B\uFF0D\uFF20]/;

export function csvCell(value: Cell): string {
  if (typeof value !== "string") return value === null ? "" : String(value);
  const safe = RISKY_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function letteringOf({ lettering }: Settings): Lettering {
  const result = readLettering(lettering);
  if (!result.ok) throw new Error("Settings are checked when read, so this lettering should be valid.");
  return result.lettering;
}

export async function exportAttemptsCsv(db: IDBDatabase): Promise<string> {
  const lettering = letteringOf((await readSettings(db)).settings);
  const sessions = new Map((await listSessions(db)).map((session) => [session.id, session]));
  const letters = (name: string | null) => {
    const pair = name && pairOf(name);
    return pair ? pairLetters(lettering, pair) : "";
  };
  const rows = (await listAttempts(db)).map((attempt) =>
    Object.values(COLUMNS).map((read) => csvCell(read(attempt, sessions.get(attempt.sessionId), letters))),
  );
  return [Object.keys(COLUMNS), ...rows].map((row) => `${row.join(",")}\r\n`).join("");
}
