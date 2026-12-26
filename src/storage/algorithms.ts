/**
 * Saved algorithms. Each does its case, and a case has at most one main algorithm.
 *
 * The first algorithm for a case becomes its main one, and later ones do not. Deleting
 * the main one leaves the case without, until the user chooses or adds another.
 *
 * The same text is not saved twice for a case. Recordings from the cube are the
 * exception, because each is its own record of what was done.
 */
import type { Hold } from "../algs/hold";
import type { QuarterTurn } from "../cube/moves";
import type { KPuzzle } from "../cube/state";
import { checkAlgorithm, resultOf } from "./check";
import { StorageError, done, transact } from "./database";
import type { Algorithm, Result } from "./types";

/** `mainCase` is only there on a main algorithm. Its index allows each case once. */
type AlgorithmRow = Algorithm & { mainCase?: string };

export const toRow = (algorithm: Algorithm): AlgorithmRow =>
  algorithm.isMain ? { ...algorithm, mainCase: algorithm.case } : algorithm;

export function fromRow({ mainCase, ...algorithm }: AlgorithmRow): Algorithm {
  return algorithm;
}

export const allAlgorithms = async (tx: IDBTransaction): Promise<Algorithm[]> =>
  (await done<AlgorithmRow[]>(tx.objectStore("algorithms").getAll())).map(fromRow);

const forCase = async (tx: IDBTransaction, name: string): Promise<Algorithm[]> =>
  (await done<AlgorithmRow[]>(tx.objectStore("algorithms").index("case").getAll(name))).map(fromRow);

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
      hold: Hold;
    };

/** Throws `Invalid` if it does not do its case. */
export function buildAlgorithm(cube: KPuzzle, given: NewAlgorithm, createdAt: string): Algorithm {
  const notPerformed = { faceTurns: null, turnMs: null, hold: null };
  const whole = { ...notPerformed, ...given, id: crypto.randomUUID(), isMain: false, createdAt };
  return checkAlgorithm(cube, whole, "The algorithm");
}

export const isRepeat = (algorithm: Algorithm, saved: readonly Algorithm[]): boolean =>
  algorithm.source !== "cube" &&
  saved.some(({ id, case: name, text }) => id !== algorithm.id && name === algorithm.case && text === algorithm.text);

const REPEATED = { ok: false, message: "This algorithm is already saved for this case." } as const;

export async function addAlgorithm(db: IDBDatabase, cube: KPuzzle, given: NewAlgorithm): Promise<Result<Algorithm>> {
  const built = resultOf(() => buildAlgorithm(cube, given, new Date().toISOString()));
  if (!built.ok) return built;
  return transact(db, "readwrite", ["algorithms"], async (tx): Promise<Result<Algorithm>> => {
    const others = await forCase(tx, built.value.case);
    if (isRepeat(built.value, others)) return REPEATED;
    const value = { ...built.value, isMain: !others.some(({ isMain }) => isMain) };
    tx.objectStore("algorithms").put(toRow(value));
    return { ok: true, value };
  });
}

/**
 * Changes the notation, which must still do the case. Turns recorded from the cube are
 * kept as they are. An algorithm from a sheet then counts as typed.
 */
export async function editAlgorithm(
  db: IDBDatabase,
  cube: KPuzzle,
  id: string,
  text: string | null,
): Promise<Result<Algorithm>> {
  return transact(db, "readwrite", ["algorithms"], async (tx): Promise<Result<Algorithm>> => {
    const before = await byId(tx, id);
    const edited = resultOf(() => checkAlgorithm(cube, { ...before, text }, "The algorithm"));
    if (!edited.ok) return edited;
    const value = edited.value;
    if (value.text !== before.text && value.source === "sheet") value.source = "typed";
    if (isRepeat(value, await forCase(tx, value.case))) return REPEATED;
    tx.objectStore("algorithms").put(toRow(value));
    return { ok: true, value };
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
