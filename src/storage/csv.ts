/**
 * Attempts as a table: one row each, oldest first, in UTF-8. The JSON export is the full
 * record, and this is for looking at. It cannot be imported.
 *
 * - An empty cell means null, or no turns in `leadIn` or `moves`. `leadIn`, `moves` and `moveMs` are separated by spaces, and a missing
 *   time inside `moveMs` is the word null, so the two always have equal lengths.
 * - `pair` and `donePair` use the current lettering, in every row.
 * - `damage` is empty, or says what is wrong with other saved data the row depends on, as
 *   words separated by spaces. "session-damaged" and "session-missing" leave `cube`,
 *   `caseCount` and the hold empty. "lettering-damaged" means the letters are the default ones.
 * - Attempts that are damaged themselves are not in the table, but are in `problems`.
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
import { checkAttempt, checkSession, resultOf } from "./check";
import { done, transact } from "./database";
import { settingsFrom, type SettingRow } from "./settings";
import type { Attempt, Session, Settings } from "./types";

type Cell = string | number | boolean | null;

type Letters = (name: string | null) => string;

const COLUMNS: Record<string, (attempt: Attempt, session: Session | undefined, letters: Letters, damage: string) => Cell> = {
  id: ({ id }) => id,
  sessionId: ({ sessionId }) => sessionId,
  cube: (_, session) => session?.cube ?? null,
  caseCount: (_, session) => session?.caseCount ?? null,
  number: ({ number }) => number,
  promptedAt: ({ promptedAt }) => promptedAt,
  endedAt: ({ endedAt }) => endedAt,
  case: (attempt) => attempt.case,
  pair: (attempt, _, letters) => letters(attempt.case),
  algorithmId: ({ algorithmId }) => algorithmId,
  outcome: ({ outcome }) => outcome,
  invalidReason: ({ invalidReason }) => invalidReason,
  recovered: ({ recovered }) => recovered,
  recoveredFrom: ({ recoveredFrom }) => recoveredFrom,
  hinted: ({ hinted }) => hinted,
  done: ({ done }) => done,
  donePair: ({ done }, _, letters) => letters(done),
  recallMs: ({ recallMs }) => recallMs,
  recallTiming: ({ recallTiming }) => recallTiming,
  executionMs: ({ executionMs }) => executionMs,
  moveTiming: ({ moveTiming }) => moveTiming,
  leadIn: ({ leadIn }) => leadIn.join(" "),
  moves: ({ moves }) => moves.join(" "),
  moveMs: ({ moveMs }) => moveMs.map(String).join(" "),
  startFacelets: ({ startFacelets }) => startFacelets,
  holdTop: (_, session) => session?.settings.hold.top ?? null,
  holdFront: (_, session) => session?.settings.hold.front ?? null,
  damage: (_attempt, _session, _letters, damage) => damage,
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

export interface AttemptsCsv {
  csv: string;
  /** Usually empty. What was damaged, in plain English. Tell the user. */
  problems: string[];
}

export async function exportAttemptsCsv(db: IDBDatabase): Promise<AttemptsCsv> {
  // Whole stores, not indexes: a damaged record can be missing from an index.
  const [settingRows, sessionRows, attemptRows] = await transact(db, "readonly", ["settings", "sessions", "attempts"], (tx) =>
    Promise.all([
      done<SettingRow[]>(tx.objectStore("settings").getAll()),
      done<{ id: string }[]>(tx.objectStore("sessions").getAll()),
      done<unknown[]>(tx.objectStore("attempts").getAll()),
    ]),
  );
  const { settings, damaged, problems } = settingsFrom(settingRows);
  const lettering = letteringOf(settings);
  const letters: Letters = (name) => {
    const pair = name && pairOf(name);
    return pair ? pairLetters(lettering, pair) : "";
  };

  const good = <T>(rows: readonly unknown[], name: string, read: (value: unknown, where: string) => T): T[] =>
    rows.flatMap((row, i) => {
      const result = resultOf(() => read(row, `${name}[${i}]`));
      if (result.ok) return [result.value];
      problems.push(result.message);
      return [];
    });
  const sessions = new Map(good(sessionRows, "sessions", checkSession).map((session) => [session.id, session]));
  const savedSessions = new Set(sessionRows.map(({ id }) => id));
  const attempts = good(attemptRows, "attempts", checkAttempt);
  attempts.sort((a, b) => (a.promptedAt < b.promptedAt ? -1 : a.promptedAt > b.promptedAt ? 1 : 0));

  let missing = 0;
  const rows = attempts.map((attempt) => {
    const session = sessions.get(attempt.sessionId);
    const damage = damaged.includes("lettering") ? ["lettering-damaged"] : [];
    if (!session) {
      const isSaved = savedSessions.has(attempt.sessionId);
      damage.push(isSaved ? "session-damaged" : "session-missing");
      if (!isSaved) missing++;
    }
    return Object.values(COLUMNS).map((read) => csvCell(read(attempt, session, letters, damage.join(" "))));
  });
  if (missing) problems.push(`Attempts whose session is missing: ${missing}.`);
  return { csv: [Object.keys(COLUMNS), ...rows].map((row) => `${row.join(",")}\r\n`).join(""), problems };
}
