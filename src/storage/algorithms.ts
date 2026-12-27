/**
 * Saved algorithms. Each does its case, and a case has at most one main algorithm.
 *
 * The first algorithm for a case becomes its main one, and later ones do not. Deleting
 * the main one leaves the case without, until the user chooses or adds another.
 *
 * The same text is not saved twice for a case. Recordings from the cube are the
 * exception, because each is its own record of what was done.
 */
import { algOutcome } from "../algs/effect";
import type { Hold } from "../algs/hold";
import { parseAlg } from "../algs/notation";
import type { QuarterTurn } from "../cube/moves";
import type { KPuzzle } from "../cube/state";
import { checkAlgorithm, resultOf } from "./check";
import { StorageError, done, transact } from "./database";
import type { Algorithm, Timing } from "./types";

/** `mainCase` is only there on a main algorithm. Its index allows each case once. */
type AlgorithmRow = Algorithm & { mainCase?: string };

export const toRow = (algorithm: Algorithm): AlgorithmRow =>
  algorithm.isMain ? { ...algorithm, mainCase: algorithm.case } : algorithm;

export function fromRow({ mainCase, ...algorithm }: AlgorithmRow): Algorithm {
  return algorithm;
}

export const allAlgorithms = async (tx: IDBTransaction): Promise<Algorithm[]> =>
  (await done<AlgorithmRow[]>(tx.objectStore("algorithms").getAll())).map(fromRow);

export const forCase = async (tx: IDBTransaction, name: string): Promise<Algorithm[]> =>
  (await done<AlgorithmRow[]>(tx.objectStore("algorithms").index("case").getAll(name))).map(fromRow);

/** Oldest first. Only algorithms from different devices can have equal times, and then the ids decide. */
export function byAge(a: Algorithm, b: Algorithm): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** When to say that a new one was saved: now, but after all that its case has. See `createdAt` in types.ts. */
export const timeAfter = (others: readonly Algorithm[]): string =>
  new Date(Math.max(Date.now(), ...others.map(({ createdAt }) => Date.parse(createdAt) + 1))).toISOString();

async function byId(tx: IDBTransaction, id: string): Promise<Algorithm> {
  const row = await done<AlgorithmRow | undefined>(tx.objectStore("algorithms").get(id));
  if (!row) throw new StorageError("not-found");
  return fromRow(row);
}

export type NewAlgorithm =
  | { source: "sheet" | "typed"; case: string; text: string }
  | {
      source: "cube";
      case: string;
      /** Notation to show with the turns, if there is any. It must do the same case. */
      text: string | null;
      faceTurns: QuarterTurn[];
      turnMs: (number | null)[];
      turnTiming: Timing | null;
      hold: Hold;
    };

/** Throws `Invalid` if it does not do its case. Give it its final time with `timeAfter` when it is saved. */
export function buildAlgorithm(cube: KPuzzle, given: NewAlgorithm): Algorithm {
  const notPerformed = { faceTurns: null, turnMs: null, turnTiming: null, hold: null };
  const whole = { ...notPerformed, ...given, id: crypto.randomUUID(), isMain: false, createdAt: timeAfter([]) };
  return checkAlgorithm(cube, whole, "The algorithm");
}

/** The saved algorithm that makes this one a repeat, if any. One that is not from the cube comes first. */
export function repeatOf(algorithm: Algorithm, saved: readonly Algorithm[]): Algorithm | undefined {
  if (algorithm.source === "cube") return undefined;
  return sameText(algorithm, saved.filter(({ id }) => id !== algorithm.id));
}

/** The one of these with the same text for the same case. One that is not from the cube comes first, then the oldest. */
export function sameText(wanted: Pick<Algorithm, "case" | "text">, saved: readonly Algorithm[]): Algorithm | undefined {
  const copies = saved.filter(({ case: name, text }) => name === wanted.case && text === wanted.text).sort(byAge);
  return copies.find(({ source }) => source !== "cube") ?? copies[0];
}

/**
 * `endsTurned` means the notation leaves the whole cube turned, as one ending in `x` does.
 * It is saved, but warn the user: the next pair is misjudged unless they turn back.
 */
export type SaveResult = { ok: true; value: Algorithm; endsTurned: boolean } | { ok: false; message: string };

function savedAs(cube: KPuzzle, value: Algorithm): SaveResult {
  const parsed = value.text === null ? null : parseAlg(value.text);
  return { ok: true, value, endsTurned: parsed?.ok === true && algOutcome(cube, parsed.alg).endsTurned };
}

const REPEATED = { ok: false, message: "This algorithm is already saved for this case." } as const;
const CHANGED = {
  ok: false,
  message: "This algorithm has been changed since this page showed it, perhaps in another tab. Look at it again, then edit it.",
} as const;

export async function addAlgorithm(db: IDBDatabase, cube: KPuzzle, given: NewAlgorithm): Promise<SaveResult> {
  const built = resultOf(() => buildAlgorithm(cube, given));
  if (!built.ok) return built;
  return transact(db, "readwrite", ["algorithms"], async (tx): Promise<SaveResult> => {
    const others = await forCase(tx, built.value.case);
    if (repeatOf(built.value, others)) return REPEATED;
    const value = { ...built.value, isMain: !others.some(({ isMain }) => isMain), createdAt: timeAfter(others) };
    tx.objectStore("algorithms").put(toRow(value));
    return savedAs(cube, value);
  });
}

/**
 * Changes the notation, which must still do the case. Turns recorded from the cube are
 * kept as they are. An algorithm from a sheet or the built-in set then counts as typed.
 *
 * `seen` is the algorithm as the page was showing it. If its text has changed since, this
 * is refused, so an old page cannot undo a newer edit.
 */
export async function editAlgorithm(
  db: IDBDatabase,
  cube: KPuzzle,
  seen: Algorithm,
  text: string | null,
): Promise<SaveResult> {
  return transact(db, "readwrite", ["algorithms"], async (tx): Promise<SaveResult> => {
    const before = await byId(tx, seen.id);
    if (before.text !== seen.text) return CHANGED;
    const edited = resultOf(() => checkAlgorithm(cube, { ...before, text }, "The algorithm"));
    if (!edited.ok) return edited;
    const value = edited.value;
    if (value.text !== before.text && value.source !== "cube") value.source = "typed";
    // Without a change it is no more of a repeat than it was, such as beside a recording with this text.
    if (value.text !== before.text && repeatOf(value, await forCase(tx, value.case))) return REPEATED;
    tx.objectStore("algorithms").put(toRow(value));
    return savedAs(cube, value);
  });
}

/** Does nothing if it is already gone. */
export async function deleteAlgorithm(db: IDBDatabase, id: string): Promise<void> {
  await transact(db, "readwrite", ["algorithms"], (tx) => {
    tx.objectStore("algorithms").delete(id);
  });
}

/** Makes this the main algorithm for its case, instead of any other. */
export async function setMainAlgorithm(db: IDBDatabase, id: string): Promise<void> {
  await transact(db, "readwrite", ["algorithms"], async (tx) => {
    const chosen = await byId(tx, id);
    const store = tx.objectStore("algorithms");
    // The old one first: the index refuses two at any moment.
    for (const other of await forCase(tx, chosen.case)) {
      if (other.isMain) store.put(toRow({ ...other, isMain: false }));
    }
    store.put(toRow({ ...chosen, isMain: true }));
  });
}

/** All of them, or those for one case. */
export function listAlgorithms(db: IDBDatabase, name?: string): Promise<Algorithm[]> {
  return transact(db, "readonly", ["algorithms"], (tx) => (name === undefined ? allAlgorithms(tx) : forCase(tx, name)));
}
