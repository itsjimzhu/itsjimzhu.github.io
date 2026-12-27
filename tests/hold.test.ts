// The hold that the whole app shares, with and without saved data. Everything is made up.
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Hold } from "../src/algs/hold";
import { SharedHold, SLOW_MS } from "../src/app/hold";
import type { SharedState } from "../src/app/shared";
import { openDatabase, StorageError, transact } from "../src/storage/database";
import * as settings from "../src/storage/settings";

const USUAL: Hold = { top: "U", front: "L" };
const GREEN: Hold = { top: "U", front: "F" };
const YELLOW: Hold = { top: "D", front: "B" };

type Opened = Pick<SharedState, "db" | "storageProblem">;
class Source {
  state: Opened = { db: null, storageProblem: null };
  listeners = new Set<() => void>();
  asked = 0;
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  needDatabase = () => void this.asked++;
  set(state: Partial<Opened>) {
    this.state = { ...this.state, ...state };
    for (const listener of [...this.listeners]) listener();
  }
}

let db: IDBDatabase;
let source: Source;
let hold: SharedHold;
let stop = () => {};
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  db = await openDatabase();
  source = new Source();
  hold = new SharedHold(source);
});
afterEach(() => {
  stop();
  db.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const save = async (value: Hold) => settings.saveSettings(db, { hold: value }, (await settings.readSettings(db)).settings);
const saved = async () => {
  const read = await settings.readSettings(db);
  return read.saved.includes("hold") ? read.settings.hold : null;
};
const shows = (value: Hold | null, problem: unknown = null) => vi.waitFor(() => expect(hold.getState()).toEqual({ hold: value, problem }));
const open = async () => {
  stop = hold.follow();
  source.set({ db });
  await vi.waitFor(() => expect(hold.getState().hold).not.toBeNull());
};

test("it is not known until the saved one is read, and the usual one is not saved by itself", async () => {
  stop = hold.follow();
  expect(source.asked).toBe(1);
  expect(hold.getState()).toEqual({ hold: null, problem: null });
  source.set({ db });
  await shows(USUAL);
  expect(await saved()).toBeNull();
});

test("the saved one is shown, never the usual one first", async () => {
  await save(YELLOW);
  const seen: unknown[] = [];
  hold.subscribe(() => seen.push(hold.getState().hold));
  await open();
  await shows(YELLOW);
  expect(seen).toEqual([YELLOW]);
});

test("a choice is shown at once and saved, and the last of several wins", async () => {
  await open();
  hold.choose(GREEN);
  expect(hold.getState().hold).toEqual(GREEN);
  hold.choose(YELLOW);
  const seen: unknown[] = [];
  hold.subscribe(() => seen.push(hold.getState().hold));
  await vi.waitFor(async () => expect(await saved()).toEqual(YELLOW));
  await shows(YELLOW);
  expect(seen).toEqual([]);
});

test("a choice made while the last one is being saved is not lost", async () => {
  await open();
  const { saveSettings } = settings;
  const saving = vi.spyOn(settings, "saveSettings").mockImplementationOnce(async (...args) => {
    hold.choose(YELLOW);
    return saveSettings(...args);
  });
  hold.choose(GREEN);
  await vi.waitFor(() => expect(saving).toHaveBeenCalledTimes(2));
  await vi.waitFor(async () => expect(await saved()).toEqual(YELLOW));
  await shows(YELLOW);
});

test("confirming the usual one saves it as his choice", async () => {
  await open();
  hold.choose(USUAL);
  await vi.waitFor(async () => expect(await saved()).toEqual(USUAL));
});

test("another tab's change shows up on coming back, and is not undone by an old screen", async () => {
  await open();
  await save(YELLOW);
  window.dispatchEvent(new Event("focus"));
  await shows(YELLOW);
  await save(GREEN);
  hold.choose(USUAL);
  await shows(GREEN, expect.stringContaining("changed in another tab"));
  expect(await saved()).toEqual(GREEN);
  hold.choose(USUAL);
  await vi.waitFor(async () => expect(await saved()).toEqual(USUAL));
  await shows(USUAL);
});

test("a change on another page is read on coming back to this one", async () => {
  await open();
  stop();
  await save(YELLOW);
  stop = hold.follow();
  expect(hold.getState().hold).toBeNull();
  await shows(YELLOW);
});

test("a damaged one gives the usual one and says so, until he chooses", async () => {
  await transact(db, "readwrite", ["settings"], (tx) => void tx.objectStore("settings").put({ key: "hold", value: { top: "U", front: "D" } }));
  await open();
  await shows(USUAL, expect.stringContaining("damaged"));
  hold.choose(GREEN);
  await shows(GREEN);
  expect(await saved()).toEqual(GREEN);
});

test("without saved data: the usual one, saying so, and a choice lasts until the app is closed", async () => {
  stop = hold.follow();
  source.set({ storageProblem: new StorageError("unavailable") });
  await shows(USUAL, expect.stringMatching(/not letting the app save data.*This is the usual solving orientation/));
  hold.choose(GREEN);
  await shows(GREEN, expect.stringContaining("Your choice lasts until the app is closed"));
  // Leaving the Lab and coming back keeps it.
  stop();
  stop = hold.follow();
  await shows(GREEN, expect.stringContaining("Your choice lasts"));
  // The database opens after all.
  source.set({ db, storageProblem: null });
  await shows(GREEN);
  expect(await saved()).toEqual(GREEN);
});

test("a database that is slow to open does not keep the picture waiting", async () => {
  await save(YELLOW);
  vi.useFakeTimers();
  stop = hold.follow();
  vi.advanceTimersByTime(SLOW_MS);
  expect(hold.getState()).toEqual({ hold: USUAL, problem: expect.stringContaining("taking long") });
  vi.useRealTimers();
  source.set({ db });
  await shows(YELLOW);
});

test("a database that closes under the app keeps the hold and says so", async () => {
  await save(YELLOW);
  await open();
  source.set({ db: null, storageProblem: new StorageError("closed") });
  await shows(YELLOW, expect.stringMatching(/Reload the page.*as it was last read/));
});

test("a choice that cannot be saved is still shown, and is saved later if nothing changed meanwhile", async () => {
  await open();
  const failing = vi.spyOn(settings, "saveSettings").mockRejectedValueOnce(new StorageError("full"));
  hold.choose(GREEN);
  await shows(GREEN, expect.stringMatching(/no space left.*Your choice lasts/));
  expect(await saved()).toBeNull();
  failing.mockRestore();
  window.dispatchEvent(new Event("focus"));
  await shows(GREEN);
  expect(await saved()).toEqual(GREEN);
});
