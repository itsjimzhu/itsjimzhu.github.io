/**
 * The browser database: opening, upgrading and transactions, on plain IndexedDB.
 *
 * A transaction ends by itself as soon as nothing is waiting on it. So inside `transact`,
 * await only requests on that transaction, never a timer, a fetch or another database.
 */
import { Invalid } from "./check";

/** Every site on the same github.io address shares one storage area, hence the prefix. */
export const DATABASE_NAME = "smart-cube-trainer.training";

export type StoreName = "settings" | "algorithms" | "sessions" | "attempts" | "solves";
export const STORES: readonly StoreName[] = ["settings", "algorithms", "sessions", "attempts", "solves"];

export type UpgradeStep = (db: IDBDatabase, transaction: IDBTransaction) => void;

/** Step n upgrades version n to n + 1. Never edit a released step: add another. */
export const STEPS: readonly UpgradeStep[] = [
  (db) => {
    db.createObjectStore("settings", { keyPath: "key" });
    const algorithms = db.createObjectStore("algorithms", { keyPath: "id" });
    algorithms.createIndex("case", "case");
    // Only main algorithms have this field, so the database itself refuses a second one.
    algorithms.createIndex("mainCase", "mainCase", { unique: true });
    db.createObjectStore("sessions", { keyPath: "id" }).createIndex("startedAt", "startedAt");
    const attempts = db.createObjectStore("attempts", { keyPath: "id" });
    attempts.createIndex("case", "case");
    attempts.createIndex("sessionId", "sessionId");
    attempts.createIndex("promptedAt", "promptedAt");
  },
  (db) => {
    db.createObjectStore("solves", { keyPath: "id" }).createIndex("startedAt", "startedAt");
  },
];

const MESSAGES = {
  unavailable: "This browser is not letting the app save data. Private windows and blocked site data can cause this.",
  unreadable:
    "The browser could not open your saved data. Close the browser completely and open it again, or restart the device. Do not clear the site's data: that deletes your history.",
  "newer-version": "The saved data belongs to a newer version of the app. Reload the page to update.",
  "upgrade-failed": "The saved data could not be updated for this version of the app. It has been left as it was.",
  full: "There is no space left to save this. Nothing was changed.",
  closed: "The connection to the saved data was closed. Reload the page.",
  invalid: "This cannot be saved.",
  "not-found": "This is no longer in the saved data.",
  failed: "The saved data could not be read or changed. Nothing was changed.",
};
export type StorageProblem = keyof typeof MESSAGES;

/** `message` is plain English, suitable for showing. `cause` is the browser's own error. */
export class StorageError extends Error {
  readonly code: StorageProblem;
  constructor(code: StorageProblem, cause?: unknown) {
    super(cause instanceof Invalid ? cause.message : MESSAGES[code], { cause });
    this.name = "StorageError";
    this.code = code;
  }
}

const nameOf = (error: unknown) => (error as { name?: string } | null | undefined)?.name;

function toStorageError(error: unknown, otherwise: StorageProblem): StorageError {
  if (error instanceof StorageError) return error;
  if (error instanceof Invalid) return new StorageError("invalid", error);
  return new StorageError(nameOf(error) === "QuotaExceededError" ? "full" : otherwise, error);
}

export interface OpenOptions {
  /** For tests. */
  name?: string;
  /** For tests. */
  steps?: readonly UpgradeStep[];
  /**
   * The database was closed under the app: another tab is upgrading it, or the user
   * cleared the site's data. Every later call fails with "closed", so ask for a reload.
   */
  onClosed?: () => void;
}

/**
 * Rejects with a `StorageError`. While another tab has an older version open it waits, however
 * long that takes, and goes on by itself. A tab that the browser has frozen does not even
 * answer, so "blocked" may never come: go by the time instead.
 */
export function openDatabase({ name = DATABASE_NAME, steps = STEPS, onClosed }: OpenOptions = {}): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      // Reading `indexedDB` can itself throw when site data is blocked.
      request = globalThis.indexedDB.open(name, steps.length);
    } catch (error) {
      reject(new StorageError("unavailable", error));
      return;
    }

    let upgrading = false;
    let stepError: unknown;

    request.onupgradeneeded = ({ oldVersion }) => {
      upgrading = true;
      const transaction = request.transaction!;
      try {
        for (const step of steps.slice(oldVersion)) step(request.result, transaction);
      } catch (error) {
        stepError = error;
        transaction.abort();
      }
    };
    request.onerror = () => {
      const error = stepError ?? request.error;
      if (nameOf(error) === "VersionError") reject(new StorageError("newer-version", error));
      else reject(toStorageError(error, upgrading ? "upgrade-failed" : nameOf(error) === "UnknownError" ? "unreadable" : "unavailable"));
    };
    request.onsuccess = () => {
      const db = request.result;
      // Otherwise this tab would block the upgrade in another.
      db.onversionchange = () => {
        db.close();
        onClosed?.();
      };
      db.onclose = () => onClosed?.();
      resolve(db);
    };
  });
}

export function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Runs `body` in one transaction and resolves once it is saved. If anything fails,
 * nothing is saved and it rejects with a `StorageError`. Browsers run writing
 * transactions on the same store one at a time, even from different tabs.
 */
export async function transact<T>(
  db: IDBDatabase,
  mode: "readonly" | "readwrite",
  stores: readonly StoreName[],
  body: (transaction: IDBTransaction) => T | Promise<T>,
): Promise<T> {
  let transaction: IDBTransaction;
  try {
    // "strict" waits for the disk, so a crash cannot lose what we said was saved.
    transaction = db.transaction([...stores], mode, { durability: mode === "readwrite" ? "strict" : "default" });
  } catch (error) {
    throw new StorageError(nameOf(error) === "InvalidStateError" ? "closed" : "failed", error);
  }
  const finished = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  finished.catch(() => {}); // Handled below, but perhaps not before the browser would complain.

  try {
    const result = await body(transaction);
    await finished;
    return result;
  } catch (error) {
    try {
      transaction.abort();
    } catch {
      // It had already ended.
    }
    await finished.catch(() => {});
    // When the disk is full, a request may only say that it was aborted.
    throw toStorageError(transaction.error ?? error, "failed");
  }
}

/** Asks the browser not to clear the data when space runs low. False means it still may. */
export async function askToKeepData(): Promise<boolean> {
  try {
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch {
    return false;
  }
}
