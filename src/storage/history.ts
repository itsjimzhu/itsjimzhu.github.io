/** Training sessions with their attempts, and timed solves. Bad records are bugs, so they throw a `StorageError`. */
import { Invalid, checkAttempt, checkSession, checkSolve } from "./check";
import { StorageError, done, transact } from "./database";
import { oldestFirst } from "./order";
import type { Algorithm, Attempt, SavedSolve, Session } from "./types";

export { oldestFirst };

function build<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw error instanceof Invalid ? new StorageError("invalid", error) : error;
  }
}

export async function startSession(db: IDBDatabase, given: Omit<Session, "id" | "endedAt">): Promise<Session> {
  const session = build(() => checkSession({ ...given, id: crypto.randomUUID(), endedAt: null }, "The session"));
  await transact(db, "readwrite", ["sessions"], (tx) => {
    tx.objectStore("sessions").put(session);
  });
  return session;
}

export async function endSession(db: IDBDatabase, id: string, endedAt: string): Promise<Session> {
  return transact(db, "readwrite", ["sessions"], async (tx) => {
    const store = tx.objectStore("sessions");
    const before = await done<Session | undefined>(store.get(id));
    if (!before) throw new StorageError("not-found");
    const session = checkSession({ ...before, endedAt }, "The session");
    store.put(session);
    return session;
  });
}

/**
 * Resolves once it is safely saved. Its session must have been started. Its algorithm may
 * have been deleted meanwhile, but one that is still here must be for the same case.
 */
export async function addAttempt(db: IDBDatabase, given: Omit<Attempt, "id">): Promise<Attempt> {
  const attempt = build(() => checkAttempt({ ...given, id: crypto.randomUUID() }, "The attempt"));
  return transact(db, "readwrite", ["algorithms", "sessions", "attempts"], async (tx) => {
    if ((await done(tx.objectStore("sessions").count(attempt.sessionId))) === 0) {
      throw new Invalid("The attempt belongs to a session that is not saved.");
    }
    if (attempt.algorithmId !== null) {
      const algorithm = await done<Algorithm | undefined>(tx.objectStore("algorithms").get(attempt.algorithmId));
      if (algorithm && algorithm.case !== attempt.case) throw new Invalid("The attempt's algorithm is for another case.");
    }
    tx.objectStore("attempts").put(attempt);
    return attempt;
  });
}

/** Resolves once it is safely saved. */
export async function addSolve(db: IDBDatabase, given: Omit<SavedSolve, "id">): Promise<SavedSolve> {
  const solve = build(() => checkSolve({ ...given, id: crypto.randomUUID() }, "The solve"));
  await transact(db, "readwrite", ["solves"], (tx) => {
    tx.objectStore("solves").put(solve);
  });
  return solve;
}

/** Newest first. */
export async function listSolves(db: IDBDatabase): Promise<SavedSolve[]> {
  const solves = await transact(db, "readonly", ["solves"], (tx) => done<SavedSolve[]>(tx.objectStore("solves").index("startedAt").getAll()));
  return solves.reverse();
}

/** All of them or none. */
export async function deleteSolves(db: IDBDatabase, ids: readonly string[]): Promise<void> {
  await transact(db, "readwrite", ["solves"], (tx) => {
    for (const id of ids) tx.objectStore("solves").delete(id);
  });
}

/** Whether anything was ever solved or practised here. */
export function hasHistory(db: IDBDatabase): Promise<boolean> {
  return transact(db, "readonly", ["solves", "attempts"], async (tx) => {
    const counts = await Promise.all([done(tx.objectStore("solves").count()), done(tx.objectStore("attempts").count())]);
    return counts.some((count) => count > 0);
  });
}

/** Oldest first. */
export function listSessions(db: IDBDatabase): Promise<Session[]> {
  return transact(db, "readonly", ["sessions"], (tx) => done(tx.objectStore("sessions").index("startedAt").getAll()));
}

/** Oldest first: all of them, or those for one case or one session. */
export async function listAttempts(
  db: IDBDatabase,
  only: { case: string } | { sessionId: string } | null = null,
): Promise<Attempt[]> {
  const attempts = await transact(db, "readonly", ["attempts"], (tx): Promise<Attempt[]> => {
    const store = tx.objectStore("attempts");
    if (!only) return done(store.index("promptedAt").getAll());
    return done("case" in only ? store.index("case").getAll(only.case) : store.index("sessionId").getAll(only.sessionId));
  });
  return attempts.sort(oldestFirst);
}
