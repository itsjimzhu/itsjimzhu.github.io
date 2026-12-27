import { beforeEach, describe, expect, test, vi } from "vitest";
import { STEPS, StorageError, askToKeepData, done, openDatabase, transact, type UpgradeStep } from "../src/storage/database";
import { addAttempt, addSolve, listAttempts, startSession } from "../src/storage/history";
import { freshBrowser, newAttempt, newSession, newSolve, open } from "./storage-helpers";

beforeEach(freshBrowser);

const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof StorageError ? error.code : `not a StorageError: ${String(error)}`),
  );

/** A made-up next version: a new field on old rows, and an index on it. */
const addNote: UpgradeStep = (_, transaction) => {
  const store = transaction.objectStore("attempts");
  store.createIndex("madeUp", "madeUp");
  const request = store.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    cursor.update({ ...cursor.value, madeUp: 1 });
    cursor.continue();
  };
};

async function withOneAttempt() {
  const db = await open();
  const attempt = await addAttempt(db, newAttempt((await startSession(db, newSession())).id));
  db.close();
  return attempt;
}

describe("upgrades", () => {
  test("from version 1, before there were solves, keep the data and make room for them", async () => {
    const old = await open("test", { steps: STEPS.slice(0, 1) });
    const attempt = await addAttempt(old, newAttempt((await startSession(old, newSession())).id));
    old.close();
    const db = await open();
    expect(db.version).toBe(2);
    expect(await listAttempts(db)).toEqual([attempt]);
    const solve = await addSolve(db, newSolve());
    expect(await transact(db, "readonly", ["solves"], (tx) => done(tx.objectStore("solves").getAll()))).toEqual([solve]);
  });

  test("to a made-up next version keep the data", async () => {
    const attempt = await withOneAttempt();
    const db = await open("test", { steps: [...STEPS, addNote] });
    expect(db.version).toBe(3);
    expect(await listAttempts(db)).toEqual([{ ...attempt, madeUp: 1 }]);
  });

  test("that fail at once or part-way leave the old data readable", async () => {
    const attempt = await withOneAttempt();
    const failAtOnce: UpgradeStep = (db, transaction) => {
      addNote(db, transaction);
      db.deleteObjectStore("sessions");
      throw new Error("made-up bug");
    };
    const failLater: UpgradeStep = (_, transaction) => {
      const store = transaction.objectStore("attempts");
      store.clear();
      store.add({ id: "x" });
      store.add({ id: "x" });
    };
    for (const step of [failAtOnce, failLater]) {
      expect(await codeOf(open("test", { steps: [...STEPS, step] }))).toBe("upgrade-failed");
      const db = await open();
      expect(db.version).toBe(2);
      expect(await listAttempts(db)).toEqual([attempt]);
      db.close();
    }
  });

  test("close this tab's database and say so", async () => {
    const onClosed = vi.fn();
    const old = await open("test", { onClosed });
    const db = await open("test", { steps: [...STEPS, addNote] });
    expect(db.version).toBe(3);
    expect(onClosed).toHaveBeenCalledOnce();
    expect(await codeOf(listAttempts(old))).toBe("closed");
  });

  test("wait for another tab that is in the way, and go on by themselves", async () => {
    const attempt = await withOneAttempt();
    const old = await open();
    old.onversionchange = null;
    const opened = vi.fn();
    const opening = open("test", { steps: [...STEPS, addNote] }).then((db) => (opened(), db));
    await new Promise((done) => setTimeout(done, 50));
    expect(opened).not.toHaveBeenCalled();
    old.close();
    const db = await opening;
    expect(db.version).toBe(3);
    expect(await listAttempts(db)).toEqual([{ ...attempt, madeUp: 1 }]);
  });

  test("say so when the user clears the site's data", async () => {
    const onClosed = vi.fn();
    const db = await open("test", { onClosed });
    db.onclose?.(new Event("close"));
    expect(onClosed).toHaveBeenCalledOnce();
  });
});

describe("clear errors", () => {
  test("for a newer database", async () => {
    (await open("test", { steps: [...STEPS, addNote] })).close();
    expect(await codeOf(open())).toBe("newer-version");
  });

  test("when there is no storage, or the browser denies it", async () => {
    vi.stubGlobal("indexedDB", undefined);
    expect(await codeOf(openDatabase())).toBe("unavailable");
    vi.stubGlobal("indexedDB", {
      open() {
        throw new DOMException("denied", "SecurityError");
      },
    });
    expect(await codeOf(openDatabase())).toBe("unavailable");
    // As Chrome does when it cannot open the files on the disk.
    const request = { error: new DOMException("made up", "UnknownError"), onerror: () => {} };
    vi.stubGlobal("indexedDB", { open: () => (queueMicrotask(() => request.onerror()), request) });
    expect(await codeOf(openDatabase())).toBe("unreadable");
    vi.unstubAllGlobals();
  });

  test("when the disk is full, and nothing is saved", async () => {
    const db = await open();
    const full = transact(db, "readwrite", ["settings"], (tx) => {
      tx.objectStore("settings").put({ key: "a" });
      throw new DOMException("full", "QuotaExceededError");
    });
    await expect(full).rejects.toMatchObject({ code: "full", message: expect.stringContaining("no space") });
    expect(await transact(db, "readonly", ["settings"], (tx) => done(tx.objectStore("settings").count()))).toBe(0);
  });
});

test("a full disk is recognised when only the transaction says so", async () => {
  const db = await open();
  const full = transact(db, "readwrite", ["settings"], (tx) => {
    Object.defineProperty(tx, "error", { value: new DOMException("made up", "QuotaExceededError") });
    throw new DOMException("made up", "AbortError");
  });
  await expect(full).rejects.toMatchObject({ code: "full" });
});

test("asking to keep the data never fails", async () => {
  vi.stubGlobal("navigator", {});
  expect(await askToKeepData()).toBe(false);
  const persist = vi.fn(async () => true);
  vi.stubGlobal("navigator", { storage: { persisted: async () => false, persist } });
  expect(await askToKeepData()).toBe(true);
  expect(persist).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
});
