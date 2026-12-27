/**
 * Export files: everything saved, as one JSON object in UTF-8. The records are those in
 * types.ts. In Python:
 *
 *     data = json.load(open("training.json", encoding="utf-8"))
 *     attempts = data["attempts"]  # a list of dicts, ready for pandas.DataFrame
 *
 * - The file depends only on the data, so equal data gives equal files. It does not say
 *   when it was made: put the date in the file's name.
 * - `settings` has every setting in use. `settingsChosen` names the ones the user chose. The
 *   rest are defaults, and importing ignores them, so they never pass for a choice.
 * - `version` is for the file, and is separate from the database's. Any change that could
 *   break a reader raises it. Then keep reading older versions, or old backups are lost.
 *   Version 2 added `solves`.
 */
import type { KPuzzle } from "../cube/state";
import { allAlgorithms, repeatOf, toRow } from "./algorithms";
import {
  Invalid, checkAlgorithm, checkAttempt, checkSession, checkSolve, checkSettingNames, checkSettings, fields, list, resultOf, same,
} from "./check";
import { settleBuiltIn } from "./builtIn";
import { STORES, done, transact } from "./database";
import { settingsFrom, type SettingRow } from "./settings";
import type { Algorithm, Attempt, SavedSolve, Session, SettingName, Settings } from "./types";

export const TRAINING_FORMAT = "smart-cube-training";
export const TRAINING_VERSION = 2;

/**
 * In characters, or about 400,000 attempts. Browsers cannot hold text much more than twice
 * as long. Screens should compare a file's size with this before reading it.
 */
export const MAX_FILE_LENGTH = 250_000_000;

interface Records {
  algorithms: Algorithm[];
  sessions: Session[];
  attempts: Attempt[];
  solves: SavedSolve[];
}

export interface TrainingFile extends Records {
  format: typeof TRAINING_FORMAT;
  version: typeof TRAINING_VERSION;
  settings: Settings;
  settingsChosen: SettingName[];
}

declare const checked: unique symbol;
/** Only `readTrainingFile` makes these. */
export type CheckedTraining = Records & Pick<TrainingFile, "settings" | "settingsChosen"> & { readonly [checked]: true };

interface CheckedRecords {
  records: Records;
  problems: string[];
  /** Good attempts that were left out only because their session was. */
  withoutSession: number;
}

/** Sorts the records into good ones and plain-English problems. */
function checkRecords(cube: KPuzzle, given: Record<keyof Records, unknown[]>): CheckedRecords {
  const problems: string[] = [];
  const good = <T extends { id: string }>(name: keyof Records, read: (value: unknown, where: string) => T): T[] => {
    const found = new Map<string, T>();
    given[name].forEach((value, i) => {
      const where = `${name}[${i}]`;
      const result = resultOf(() => read(value, where));
      if (!result.ok) problems.push(result.message);
      else if (found.has(result.value.id)) problems.push(`${where} has the same id as an earlier one.`);
      else found.set(result.value.id, result.value);
    });
    return [...found.values()];
  };

  const mains = new Set<string>();
  const texts = new Set<string>();
  const algorithms = good("algorithms", (value, where) => checkAlgorithm(cube, value, where)).filter((algorithm) => {
    const { id, isMain, source, case: name, text } = algorithm;
    if (isMain && mains.has(name)) {
      problems.push(`Algorithm ${id} is a second main algorithm for ${name}.`);
      return false;
    }
    if (source !== "cube" && texts.has(`${name} ${text}`)) {
      problems.push(`Algorithm ${id} is a second copy of the same algorithm for ${name}.`);
      return false;
    }
    if (isMain) mains.add(name);
    if (source !== "cube") texts.add(`${name} ${text}`);
    return true;
  });
  const sessions = good("sessions", checkSession);
  const sessionIds = new Set(sessions.map(({ id }) => id));
  const caseOfAlgorithm = new Map(algorithms.map((algorithm) => [algorithm.id, algorithm.case]));
  let withoutSession = 0;
  const attempts = good("attempts", checkAttempt).filter((attempt) => {
    if (!sessionIds.has(attempt.sessionId)) {
      problems.push(`Attempt ${attempt.id} belongs to an unknown session.`);
      withoutSession++;
      return false;
    }
    if (!fitsAlgorithm(attempt, caseOfAlgorithm)) {
      problems.push(`Attempt ${attempt.id} has an algorithm for another case.`);
      return false;
    }
    return true;
  });
  return { records: { algorithms, sessions, attempts, solves: good("solves", checkSolve) }, problems, withoutSession };
}

/** The algorithm may have been deleted, but if it is known it must be for the same case. */
function fitsAlgorithm(attempt: Attempt, caseOfAlgorithm: ReadonlyMap<string, string>): boolean {
  const { algorithmId } = attempt;
  return algorithmId === null || (caseOfAlgorithm.get(algorithmId) ?? attempt.case) === attempt.case;
}

export interface TrainingExport {
  json: string;
  /**
   * Usually empty. Damaged records, which are left out because the file could not be
   * imported with them. Tell the user. Good attempts whose session is damaged are left
   * out too, but the CSV has them.
   */
  problems: string[];
}

export async function exportTraining(db: IDBDatabase, cube: KPuzzle): Promise<TrainingExport> {
  // One transaction, so that the parts belong together.
  const [settingRows, algorithms, sessions, attempts, solves] = await transact(db, "readonly", STORES, (tx) =>
    Promise.all([
      done<SettingRow[]>(tx.objectStore("settings").getAll()),
      allAlgorithms(tx),
      done<unknown[]>(tx.objectStore("sessions").getAll()),
      done<unknown[]>(tx.objectStore("attempts").getAll()),
      done<unknown[]>(tx.objectStore("solves").getAll()),
    ]),
  );
  const { settings, saved, problems } = settingsFrom(settingRows);
  const found = checkRecords(cube, { algorithms, sessions, attempts, solves });
  const file: TrainingFile = {
    format: TRAINING_FORMAT, version: TRAINING_VERSION, settings, settingsChosen: saved, ...found.records,
  };
  const json = JSON.stringify(file);
  const more: string[] = [];
  if (found.withoutSession) {
    more.push(`Attempts left out only because their session is damaged or missing: ${found.withoutSession}. The CSV export has them.`);
  }
  if (json.length > MAX_FILE_LENGTH) more.push("There is so much saved data that this app could not import this file again.");
  return { json, problems: [...problems, ...found.problems, ...more] };
}

export type TrainingFileResult = { ok: true; training: CheckedTraining } | { ok: false; problems: string[] };

/** Checks the whole file without saving anything. Never throws for a bad file. */
export function readTrainingFile(cube: KPuzzle, json: string): TrainingFileResult {
  const refuse = (problem: string): TrainingFileResult => ({ ok: false, problems: [problem] });
  if (json.length > MAX_FILE_LENGTH) return refuse("This file is too big to be a backup from this app.");
  let whole: Partial<Record<string, unknown>> | null;
  try {
    whole = JSON.parse(json.replace(/^\uFEFF/, ""));
  } catch {
    return refuse("This file is damaged or is not JSON.");
  }
  if (whole?.format !== TRAINING_FORMAT) return refuse("This is not a backup from this app.");
  if (whole.version !== 1 && whole.version !== TRAINING_VERSION) {
    return refuse(`This app can only read version ${TRAINING_VERSION} or older of the backup file. Reload the page to update it.`);
  }
  if (whole.version === 1) whole = { ...whole, solves: [] };
  const parts = resultOf(() => {
    const file = fields(whole, "The file", ["format", "version", "settings", "settingsChosen", "algorithms", "sessions", "attempts", "solves"]);
    return {
      settings: checkSettings(file.settings, "settings"),
      settingsChosen: checkSettingNames(file.settingsChosen, "settingsChosen"),
      given: {
        algorithms: list(file.algorithms, "algorithms"),
        sessions: list(file.sessions, "sessions"),
        attempts: list(file.attempts, "attempts"),
        solves: list(file.solves, "solves"),
      },
    };
  });
  if (!parts.ok) return refuse(parts.message);
  const { given, ...settings } = parts.value;
  const { records, problems } = checkRecords(cube, given);
  if (problems.length) return { ok: false, problems };
  return { ok: true, training: { ...settings, ...records } as CheckedTraining };
}

export type Counts = Record<keyof Records, number>;

export interface ImportSummary {
  added: Counts;
  /** Already here. Algorithms also count if the same text is saved for the case. */
  unchanged: Counts;
  /** Here, but different in the file, so the one here was kept. */
  kept: Counts;
  /** Sessions here that had no end, and got it from the file. Not in the counts above. */
  sessionsEnded: number;
  /** Attempts here whose algorithm was deleted, and that now point to the file's copy of it. Not in the counts above. */
  attemptsRelinked: number;
  /** Cases where the file's main algorithm did not become the main one here. There may be none here. */
  mainsKept: string[];
  /** Settings chosen both here and in the file, but differently. The ones here were kept. */
  settingsKept: SettingName[];
  /** Settings that were damaged here, and were replaced by the file's. */
  settingsRepaired: SettingName[];
  /** Built-in algorithms here that made room for the file's. None if there were others too. */
  builtInReplaced: number;
  /** If they made room: how many of them the file does not have, so that they are gone. */
  builtInGone: number;
  /** If they made room: how many in the file were not here. The user may have deleted some of them here. */
  builtInNew: number;
}

/**
 * Saves a checked file completely or not at all.
 * - "merge" adds what is missing. It changes nothing that is already here, except to fill
 *   in the end of a session, to replace a damaged setting, and to point an attempt whose
 *   algorithm was deleted to the file's copy of it. A main algorithm here stays the main
 *   one. Settings are taken only if chosen in the file and not here. If there are only
 *   built-in algorithms here, the file's take their place, so that a new device gets the
 *   user's own list, without what they deleted from it.
 * - "replace" deletes everything here first. The screen should ask before this.
 *
 * After either, the built-in algorithms are never put in by themselves.
 */
export function importTraining(db: IDBDatabase, training: CheckedTraining, mode: "merge" | "replace"): Promise<ImportSummary> {
  return transact(db, "readwrite", STORES, (tx) => importInto(tx, training, mode));
}

/**
 * What `importTraining` would do now, without changing anything. It does the import and
 * then takes it back, so the two can never disagree.
 */
export async function previewImport(db: IDBDatabase, training: CheckedTraining, mode: "merge" | "replace"): Promise<ImportSummary> {
  const undo = new Error("Only a preview.");
  let summary: ImportSummary | undefined;
  try {
    await transact(db, "readwrite", STORES, async (tx) => {
      summary = await importInto(tx, training, mode);
      throw undo;
    });
  } catch (error) {
    if ((error as Error).cause !== undo) throw error;
  }
  return summary!;
}

async function importInto(tx: IDBTransaction, training: CheckedTraining, mode: "merge" | "replace"): Promise<ImportSummary> {
  const counts = (): Counts => ({ algorithms: 0, sessions: 0, attempts: 0, solves: 0 });
  const summary: ImportSummary = {
    added: counts(), unchanged: counts(), kept: counts(),
    sessionsEnded: 0, attemptsRelinked: 0, mainsKept: [], settingsKept: [], settingsRepaired: [], builtInReplaced: 0, builtInGone: 0, builtInNew: 0,
  };

  if (mode === "replace") for (const name of STORES) tx.objectStore(name).clear();
  settleBuiltIn(tx);
  const everything = <T>(name: keyof Records) => done<T[]>(tx.objectStore(name).getAll());

  const settings = settingsFrom(await done<SettingRow[]>(tx.objectStore("settings").getAll()));
  for (const key of training.settingsChosen) {
    const value = training.settings[key];
    if (settings.saved.includes(key)) {
      if (!same(settings.settings[key], value)) summary.settingsKept.push(key);
      continue;
    }
    tx.objectStore("settings").put({ key, value });
    if (settings.damaged.includes(key)) summary.settingsRepaired.push(key);
  }

  // Compared only with what was here before: the file has no repeats of its own.
  let here = await allAlgorithms(tx);
  /** From the id of one that makes room to that of the same algorithm in the file, for the attempts here. */
  const moved = new Map<string, string>();
  if (here.length && training.algorithms.length && here.every(({ source }) => source === "built-in")) {
    const ids = new Set(training.algorithms.map(({ id }) => id));
    const key = (algorithm: Algorithm) => `${algorithm.case} ${algorithm.text}`;
    const byText = new Map(training.algorithms.map((algorithm) => [key(algorithm), algorithm.id]));
    const textsHere = new Set(here.map(key));
    for (const algorithm of here) {
      tx.objectStore("algorithms").delete(algorithm.id);
      const twin = byText.get(key(algorithm));
      if (!twin) summary.builtInGone++;
      if (twin && !ids.has(algorithm.id)) moved.set(algorithm.id, twin);
    }
    summary.builtInReplaced = here.length;
    summary.builtInNew = training.algorithms.filter((algorithm) => !textsHere.has(key(algorithm))).length;
    here = [];
  }
  const algorithmsById = new Map(here.map((algorithm) => [algorithm.id, algorithm]));
  const mains = new Set(here.filter(({ isMain }) => isMain).map((algorithm) => algorithm.case));
  const caseOfAlgorithm = new Map(here.map((algorithm) => [algorithm.id, algorithm.case]));
  /** From an id in the file to the id of the same algorithm here. */
  const idHere = new Map<string, string>();
  for (const algorithm of training.algorithms) {
    const before = algorithmsById.get(algorithm.id);
    const copy = before ?? repeatOf(algorithm, here);
    const isMain = copy ? copy.isMain : algorithm.isMain && !mains.has(algorithm.case);
    const mainDropped = algorithm.isMain && !isMain;
    if (mainDropped) summary.mainsKept.push(algorithm.case);
    if (copy) {
      idHere.set(algorithm.id, copy.id);
      const differs = before ? !same(before, algorithm) : mainDropped;
      summary[differs ? "kept" : "unchanged"].algorithms++;
    } else {
      caseOfAlgorithm.set(algorithm.id, algorithm.case);
      tx.objectStore("algorithms").put(toRow({ ...algorithm, isMain }));
      summary.added.algorithms++;
    }
  }

  const sessions = new Map((await everything<Session>("sessions")).map((session) => [session.id, session]));
  for (const session of training.sessions) {
    const before = sessions.get(session.id);
    const ends = before?.endedAt === null && session.endedAt !== null && same({ ...before, endedAt: session.endedAt }, session);
    if (!before || ends) tx.objectStore("sessions").put(session);
    if (ends) summary.sessionsEnded++;
    else summary[!before ? "added" : same(before, session) ? "unchanged" : "kept"].sessions++;
  }

  const attempts = new Map((await everything<Attempt>("attempts")).map((attempt) => [attempt.id, attempt]));
  for (const attempt of moved.size ? attempts.values() : []) {
    const algorithmId = attempt.algorithmId && moved.get(attempt.algorithmId);
    if (!algorithmId) continue;
    const linked = { ...attempt, algorithmId };
    attempts.set(attempt.id, linked);
    tx.objectStore("attempts").put(linked);
  }
  for (const given of training.attempts) {
    const algorithmId = given.algorithmId && (idHere.get(given.algorithmId) ?? given.algorithmId);
    const attempt: Attempt = { ...given, algorithmId };
    const before = attempts.get(attempt.id);
    const isLost = (id: string | null) => id !== null && !caseOfAlgorithm.has(id);
    const relink =
      before !== undefined && isLost(before.algorithmId) && algorithmId !== null && !isLost(algorithmId) && same({ ...before, algorithmId }, attempt);
    if (!before || relink) {
      // The file was checked by itself, but may name an algorithm that only exists here.
      if (!fitsAlgorithm(attempt, caseOfAlgorithm)) throw new Invalid(`Attempt ${attempt.id} has an algorithm for another case.`);
      tx.objectStore("attempts").put(attempt);
    }
    if (relink) summary.attemptsRelinked++;
    else summary[!before ? "added" : same(before, attempt) ? "unchanged" : "kept"].attempts++;
  }

  const solves = new Map((await everything<SavedSolve>("solves")).map((solve) => [solve.id, solve]));
  for (const solve of training.solves) {
    const before = solves.get(solve.id);
    if (!before) tx.objectStore("solves").put(solve);
    summary[!before ? "added" : same(before, solve) ? "unchanged" : "kept"].solves++;
  }
  return summary;
}
