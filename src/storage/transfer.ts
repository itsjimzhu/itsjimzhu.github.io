/**
 * Export files: everything saved, as one JSON object in UTF-8. The records are those in
 * types.ts. In Python:
 *
 *     data = json.load(open("training.json", encoding="utf-8"))
 *     attempts = data["attempts"]  # a list of dicts, ready for pandas.DataFrame
 *
 * - The file depends only on the data, so equal data gives equal files. It does not say
 *   when it was made: put the date in the file's name.
 * - `version` is for the file, and is separate from the database's. Any change that could
 *   break a reader raises it. Then keep reading older versions, or old backups are lost.
 */
import type { KPuzzle } from "../cube/state";
import { allAlgorithms, isRepeat, toRow } from "./algorithms";
import { checkAlgorithm, checkAttempt, checkSession, checkSettings, fields, list, resultOf } from "./check";
import { STORES, done, transact } from "./database";
import { SETTING_NAMES, settingsFrom, type SettingRow } from "./settings";
import type { Algorithm, Attempt, Result, Session, Settings } from "./types";

export const TRAINING_FORMAT = "smart-cube-training";
export const TRAINING_VERSION = 1;

interface Records {
  algorithms: Algorithm[];
  sessions: Session[];
  attempts: Attempt[];
}

export interface TrainingFile extends Records {
  format: typeof TRAINING_FORMAT;
  version: typeof TRAINING_VERSION;
  /** The ones in use, including defaults that were never changed. */
  settings: Settings;
}

declare const checked: unique symbol;
/** Only `readTrainingFile` makes these. */
export type CheckedTraining = Records & { settings: Settings; readonly [checked]: true };

/** Sorts the records into good ones and plain-English problems. */
function checkRecords(cube: KPuzzle, given: Record<keyof Records, unknown[]>): { records: Records; problems: string[] } {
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
  const attempts = good("attempts", checkAttempt).filter(({ id, sessionId }) => {
    if (!sessionIds.has(sessionId)) problems.push(`Attempt ${id} belongs to an unknown session.`);
    return sessionIds.has(sessionId);
  });
  return { records: { algorithms, sessions, attempts }, problems };
}

export interface TrainingExport {
  json: string;
  /**
   * Usually empty. Damaged records, which are left out because the file could not be
   * imported with them. Tell the user.
   */
  problems: string[];
}

export async function exportTraining(db: IDBDatabase, cube: KPuzzle): Promise<TrainingExport> {
  // One transaction, so that the parts belong together.
  const [settingRows, algorithms, sessions, attempts] = await transact(db, "readonly", STORES, (tx) =>
    Promise.all([
      done<SettingRow[]>(tx.objectStore("settings").getAll()),
      allAlgorithms(tx),
      done<unknown[]>(tx.objectStore("sessions").getAll()),
      done<unknown[]>(tx.objectStore("attempts").getAll()),
    ]),
  );
  const { settings, problems } = settingsFrom(settingRows);
  const found = checkRecords(cube, { algorithms, sessions, attempts });
  const file: TrainingFile = { format: TRAINING_FORMAT, version: TRAINING_VERSION, settings, ...found.records };
  return { json: JSON.stringify(file), problems: [...problems, ...found.problems] };
}

export type TrainingFileResult = { ok: true; training: CheckedTraining } | { ok: false; problems: string[] };

/** Checks the whole file without saving anything. Never throws for a bad file. */
export function readTrainingFile(cube: KPuzzle, json: string): TrainingFileResult {
  const refuse = (...problems: string[]): TrainingFileResult => ({ ok: false, problems });
  let whole: Partial<Record<string, unknown>> | null;
  try {
    whole = JSON.parse(json.replace(/^\uFEFF/, ""));
  } catch {
    return refuse("This file is damaged or is not JSON.");
  }
  if (whole?.format !== TRAINING_FORMAT) return refuse("This is not a training export from this app.");
  if (whole.version !== TRAINING_VERSION) {
    return refuse(`This app can only read version ${TRAINING_VERSION} of the export file. Reload the page to update it.`);
  }
  const parts: Result<{ settings: Settings; given: Record<keyof Records, unknown[]> }> = resultOf(() => {
    const file = fields(whole, "The file", ["format", "version", "settings", "algorithms", "sessions", "attempts"]);
    return {
      settings: checkSettings(file.settings, "settings"),
      given: {
        algorithms: list(file.algorithms, "algorithms"),
        sessions: list(file.sessions, "sessions"),
        attempts: list(file.attempts, "attempts"),
      },
    };
  });
  if (!parts.ok) return refuse(parts.message);
  const { records, problems } = checkRecords(cube, parts.value.given);
  if (problems.length) return refuse(...problems);
  return { ok: true, training: { settings: parts.value.settings, ...records } as CheckedTraining };
}

export type Counts = Record<keyof Records, number>;

export interface ImportSummary {
  added: Counts;
  /** Already here. Algorithms also count if the same text is saved for the case. */
  unchanged: Counts;
  /** Here with the same id but different contents, so the one here was kept. */
  kept: Counts;
  /** Settings that differ in the file, where the ones here were kept. */
  settingsKept: (keyof Settings)[];
}

/**
 * Saves a checked file completely or not at all.
 * - "merge" adds what is missing and changes nothing that is already here. A main
 *   algorithm here stays the main one. Settings are taken only if never saved here.
 * - "replace" deletes everything here first. The screen should ask before this.
 */
export async function importTraining(
  db: IDBDatabase,
  training: CheckedTraining,
  mode: "merge" | "replace",
): Promise<ImportSummary> {
  const counts = (): Counts => ({ algorithms: 0, sessions: 0, attempts: 0 });
  const summary: ImportSummary = { added: counts(), unchanged: counts(), kept: counts(), settingsKept: [] };

  return transact(db, "readwrite", STORES, async (tx) => {
    if (mode === "replace") for (const name of STORES) tx.objectStore(name).clear();

    const settings = settingsFrom(await done<SettingRow[]>(tx.objectStore("settings").getAll()));
    for (const key of SETTING_NAMES) {
      const value = training.settings[key];
      if (!settings.saved.includes(key)) tx.objectStore("settings").put({ key, value });
      else if (!same(settings.settings[key], value)) summary.settingsKept.push(key);
    }

    const add = <T extends { id: string }>(name: keyof Records, here: T[], given: T[], save: (record: T) => boolean) => {
      const known = new Map(here.map((record) => [record.id, record]));
      for (const record of given) {
        const before = known.get(record.id);
        if (before) summary[same(before, record) ? "unchanged" : "kept"][name]++;
        else summary[save(record) ? "added" : "unchanged"][name]++;
      }
    };

    // Compared only with what was here before: the file has no repeats of its own.
    const here = await allAlgorithms(tx);
    const mains = new Set(here.filter(({ isMain }) => isMain).map((algorithm) => algorithm.case));
    add("algorithms", here, training.algorithms, (algorithm) => {
      if (isRepeat(algorithm, here)) return false;
      const isMain = algorithm.isMain && !mains.has(algorithm.case);
      tx.objectStore("algorithms").put(toRow({ ...algorithm, isMain }));
      return true;
    });
    for (const name of ["sessions", "attempts"] as const) {
      const store = tx.objectStore(name);
      add<Session | Attempt>(name, await done(store.getAll()), training[name], (record) => {
        store.put(record);
        return true;
      });
    }
    return summary;
  });
}

/** Records built by check.ts have their fields in a fixed order, so their JSON can be compared. */
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
