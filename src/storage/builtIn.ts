/**
 * The algorithms that come with the app: one for every pair of the buffers UF and UFR.
 *
 * They are put in by themselves only once, into an empty app. After that a note in the
 * database says so, and nothing here is saved again unless the user asks for it. So what was
 * edited or deleted stays that way, also when a later version has other algorithms.
 */
import { readCsv } from "../algs/csv";
import type { PieceKind } from "../algs/stickers";
import { allAlgorithms, byAge, forCase, sameText, timeAfter, toRow } from "./algorithms";
import { caseOf } from "./cases";
import { StorageError, done, transact } from "./database";
import { settingsFrom, type SettingRow } from "./settings";
import type { Algorithm } from "./types";

export const BUILT_IN_BUFFERS: Readonly<Record<PieceKind, string>> = { corner: "UFR", edge: "UF" };

export interface BuiltIn {
  kind: PieceKind;
  case: string;
  text: string;
}

export const NOT_LOADED = "The built-in algorithms could not be loaded. Check your connection, then reload the page.";

let loaded: Promise<BuiltIn[]> | null = null;

/** Loads them when first needed. Rejects if that fails, and then tries again the next time. */
export function loadBuiltIn(): Promise<BuiltIn[]> {
  loaded ??= import("./built-in/sheets").then((sheets) => [...readSet("corner", sheets.corner), ...readSet("edge", sheets.edge)]);
  loaded.catch(() => (loaded = null));
  return loaded;
}

/**
 * Only takes the sheet apart. The tests check that every algorithm does its pair and is
 * written as the app saves it, so that a phone need not do that at the first start.
 */
function readSet(kind: PieceKind, csv: string): BuiltIn[] {
  const read = readCsv(csv);
  if (!read.ok) throw new Error(read.message);
  const [firsts] = read.rows;
  return read.rows.slice(2).flatMap(([second, , ...cells]) =>
    cells.flatMap((text, i) => (text ? [{ kind, case: caseOf({ buffer: BUILT_IN_BUFFERS[kind], first: firsts[i + 2], second }), text }] : [])),
  );
}

const newRow = ({ case: name, text }: BuiltIn, isMain: boolean, createdAt: string): Algorithm => ({
  id: crypto.randomUUID(), case: name, text, source: "built-in", faceTurns: null, turnMs: null, turnTiming: null, hold: null, isMain, createdAt,
});

/**
 * In the settings store, but no setting: `settingsFrom` and the backup file leave it out.
 * - "offer": there was something here already, so nothing was put in. Offer it.
 * - "settled": they were put in, or the user has decided about them, or loaded a backup.
 */
const NOTE = "builtIn";
type Note = "offer" | "settled";
const readNote = async (tx: IDBTransaction): Promise<Note | null> => {
  const row = await done<SettingRow | undefined>(tx.objectStore("settings").get(NOTE));
  return row ? (row.value === "offer" ? "offer" : "settled") : null;
};
/** For a transaction that changes the algorithms in a way that decides about these. */
export const settleBuiltIn = (tx: IDBTransaction): void => void tx.objectStore("settings").put({ key: NOTE, value: "settled" });

/** Whether to offer them, because the user had something already and has not answered. */
export const isOffered = (db: IDBDatabase): Promise<boolean> =>
  transact(db, "readonly", ["settings"], async (tx) => (await readNote(tx)) === "offer");

/** The user does not want them. */
export const declineBuiltIn = (db: IDBDatabase): Promise<void> => transact(db, "readwrite", ["settings"], settleBuiltIn);

export interface FirstUse {
  /** How many were put in by this. */
  putIn: number;
  /** Why they could not be, in plain English. Nothing was changed then. */
  problem: string | null;
}

/** What is known for good about a database that is open. A failure or another buffer is looked at again. */
const known = new WeakMap<IDBDatabase, Promise<FirstUse>>();

/**
 * Puts them in if nothing was ever saved here. Call it before reading the algorithms: after
 * the first time it costs nothing. While the database is open it keeps giving the first
 * answer, so that every page can say what happened. Never rejects.
 */
export function firstUse(db: IDBDatabase, load: () => Promise<BuiltIn[]> = loadBuiltIn): Promise<FirstUse> {
  const before = known.get(db);
  if (before) return before;
  const now = putInFirst(db, load).then(
    ({ isFinal, putIn }): FirstUse => {
      if (!isFinal) known.delete(db);
      return { putIn, problem: null };
    },
    (error: unknown): FirstUse => {
      known.delete(db);
      return { putIn: 0, problem: error instanceof StorageError ? error.message : NOT_LOADED };
    },
  );
  known.set(db, now);
  return now;
}

async function putInFirst(db: IDBDatabase, load: () => Promise<BuiltIn[]>): Promise<{ isFinal: boolean; putIn: number }> {
  // Everything is decided in the transaction that saves, so two tabs cannot both do it.
  const decide = (set: BuiltIn[] | null) =>
    transact(db, "readwrite", ["settings", "algorithms", "attempts"], async (tx) => {
      const rows = await done<SettingRow[]>(tx.objectStore("settings").getAll());
      if (rows.some(({ key }) => key === NOTE)) return { isFinal: true, putIn: 0 };
      // Attempts without algorithms: they were deleted.
      const [algorithms, attempts] = await Promise.all([done(tx.objectStore("algorithms").count()), done(tx.objectStore("attempts").count())]);
      const { cornerBuffer, edgeBuffer } = settingsFrom(rows).settings;
      const fits = { corner: cornerBuffer === BUILT_IN_BUFFERS.corner, edge: edgeBuffer === BUILT_IN_BUFFERS.edge };
      const isEmpty = !algorithms && !attempts;
      if (isEmpty && !fits.corner && !fits.edge) return { isFinal: false, putIn: 0 };
      if (!isEmpty) {
        tx.objectStore("settings").put({ key: NOTE, value: "offer" });
        return { isFinal: true, putIn: 0 };
      }
      // Only now are they needed.
      if (!set) return null;
      const createdAt = timeAfter([]);
      const wanted = set.filter(({ kind }) => fits[kind]);
      for (const each of wanted) tx.objectStore("algorithms").put(toRow(newRow(each, true, createdAt)));
      settleBuiltIn(tx);
      return { isFinal: true, putIn: wanted.length };
    });
  return (await decide(null)) ?? (await decide(await load()))!;
}

/** How many of these are built-in ones of an earlier version of the app: `set` has another for their pair now. */
export function countOlder(set: readonly BuiltIn[], saved: readonly Algorithm[]): number {
  const texts = new Map(set.map((each) => [each.case, each.text]));
  return saved.filter(({ source, case: name, text }) => source === "built-in" && texts.has(name) && texts.get(name) !== text).length;
}

export interface Possible {
  /** For pairs that have no algorithm. */
  fill: BuiltIn[];
  /** For pairs that have others, but not this one. */
  beside: BuiltIn[];
}

/** What could be added to these. Give only those for the user's buffers. */
export function possible(set: readonly BuiltIn[], saved: readonly Algorithm[]): Possible {
  const texts = new Map<string, Set<string | null>>();
  for (const { case: name, text } of saved) texts.set(name, (texts.get(name) ?? new Set()).add(text));
  return {
    fill: set.filter((each) => !texts.has(each.case)),
    beside: set.filter((each) => texts.has(each.case) && !texts.get(each.case)!.has(each.text)),
  };
}

/**
 * Adds one kind of `possible`, compared with what is saved now. Changes nothing that is
 * there: one beside others never becomes the main one. Returns how many it added.
 */
export function addBuiltIn(db: IDBDatabase, set: readonly BuiltIn[], which: keyof Possible): Promise<number> {
  return transact(db, "readwrite", ["settings", "algorithms"], async (tx) => {
    const saved = await allAlgorithms(tx);
    const wanted = possible(set, saved)[which];
    for (const each of wanted) {
      const others = saved.filter((other) => other.case === each.case);
      tx.objectStore("algorithms").put(toRow(newRow(each, which === "fill", timeAfter(others))));
    }
    settleBuiltIn(tx);
    return wanted.length;
  });
}

/** Makes this one the main one for its pair, and adds it if it is gone. The others stay. */
export function putBackBuiltIn(db: IDBDatabase, builtIn: BuiltIn): Promise<void> {
  return transact(db, "readwrite", ["settings", "algorithms"], async (tx) => {
    const store = tx.objectStore("algorithms");
    const others = await forCase(tx, builtIn.case);
    // The old main one first: the index refuses two at any moment.
    for (const other of others) if (other.isMain) store.put(toRow({ ...other, isMain: false }));
    const copy = sameText(builtIn, others);
    store.put(toRow(copy ? { ...copy, isMain: true } : newRow(builtIn, true, timeAfter(others))));
    settleBuiltIn(tx);
  });
}

/**
 * Deletes those that are still as they came. An edited one counts as the user's own, and so
 * does one that was in an imported sheet too. If a pair loses its main one and has others, the
 * oldest of them becomes it: of one sheet, the first. Returns how many went.
 */
export function removeBuiltIn(db: IDBDatabase): Promise<number> {
  return transact(db, "readwrite", ["settings", "algorithms"], async (tx) => {
    const store = tx.objectStore("algorithms");
    const all = await allAlgorithms(tx);
    const gone = all.filter(({ source }) => source === "built-in");
    for (const { id } of gone) store.delete(id);
    const withoutMain = new Set(gone.filter(({ isMain }) => isMain).map((algorithm) => algorithm.case));
    const own = all.filter(({ source }) => source !== "built-in").sort(byAge);
    for (const algorithm of own) {
      if (withoutMain.delete(algorithm.case)) store.put(toRow({ ...algorithm, isMain: true }));
    }
    settleBuiltIn(tx);
    return gone.length;
  });
}
