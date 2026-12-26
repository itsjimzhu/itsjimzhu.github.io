/**
 * How the cube is held, for pages that show the cube but must also work without saved data.
 * It is the setting that Algorithms and Practice use, and it is only about showing: nothing
 * here reaches the cube, its tracking or a recording.
 */
import type { Hold } from "../algs/hold";
import { StorageError } from "../storage/database";
import { DEFAULT_SETTINGS, readSettings, saveSettings } from "../storage/settings";
import type { Settings } from "../storage/types";
import type { HoldController, HoldState } from "./holdTypes";
import type { SharedState } from "./shared";

/** After this long the usual hold is shown. The saved one still follows once it is there. */
export const SLOW_MS = 2000;

const SLOW = "Your saved data is taking long to open.";
const DAMAGED = "The hold you saved is damaged, so this is the usual one. Choose again.";
const CHANGED = "The hold was changed in another tab, so your choice was not saved. This is how it is now.";

interface Source {
  getState(): Pick<SharedState, "db" | "storageProblem">;
  subscribe(listener: () => void): () => void;
  needDatabase(): void;
}

const NOTHING: HoldState = { hold: null, problem: null };

export class SharedHold implements HoldController {
  #source: Source;
  #state = NOTHING;
  #listeners = new Set<() => void>();
  /** As last read or saved. A change is refused if they are no longer like this. */
  #settings: Settings | null = null;
  /** Chosen, and not saved yet or not possible to save. */
  #wanted: Hold | null = null;
  #jobs: Promise<void> = Promise.resolve();

  constructor(source: Source) {
    this.#source = source;
  }

  getState = (): HoldState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Opens the saved data and keeps up with it while a page shows the cube. Returns the function that ends it. */
  follow(): () => void {
    let db: IDBDatabase | null = null;
    const look = () => {
      const now = this.#source.getState();
      if (now.db && now.db !== db) this.#update(now.db);
      db = now.db;
      if (!db && now.storageProblem) this.#without(now.storageProblem.message);
    };
    // Another tab may have changed it.
    const again = () => {
      if (db && !document.hidden) this.#update(db);
    };
    // Another page may have changed it too, so do not show the old one until it is read.
    if (!this.#wanted) this.#set(NOTHING);
    const stop = this.#source.subscribe(look);
    this.#source.needDatabase();
    look();
    const slow = setTimeout(() => {
      if (!this.#state.hold) this.#without(SLOW);
    }, SLOW_MS);
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      stop();
      clearTimeout(slow);
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }

  choose = (hold: Hold): void => {
    this.#wanted = hold;
    const { db, storageProblem } = this.#source.getState();
    if (!db) return this.#without(storageProblem?.message ?? SLOW);
    this.#set({ hold, problem: null });
    this.#update(db);
  };

  /** Everything was closed. */
  reset(): void {
    this.#settings = this.#wanted = null;
    this.#set(NOTHING);
  }

  /** Saves what is wanted, or reads what is saved. One at a time, so that the last choice wins. */
  #update(db: IDBDatabase): void {
    const isOpen = () => this.#source.getState().db === db;
    this.#jobs = this.#jobs.then(async () => {
      if (!isOpen()) return;
      try {
        await this.#readOrSave(db, isOpen);
      } catch (error) {
        if (isOpen()) this.#without(error instanceof StorageError ? error.message : "The saved data could not be read or changed.");
      }
    });
  }

  async #readOrSave(db: IDBDatabase, isOpen: () => boolean): Promise<void> {
    let problem: string | null = null;
    const read = async () => {
      const { settings, damaged } = await readSettings(db);
      if (isOpen()) this.#settings = settings;
      if (damaged.includes("hold")) problem = DAMAGED;
    };
    if (!this.#wanted || !this.#settings) await read();
    const wanted = this.#wanted;
    if (wanted && this.#settings) {
      const result = await saveSettings(db, { hold: wanted }, this.#settings);
      if (result.ok) problem = null;
      if (result.ok && isOpen()) this.#settings = result.value;
      if (!result.ok) {
        await read();
        problem = CHANGED;
      }
      // Something newer was chosen meanwhile, and its turn comes next.
      if (this.#wanted !== wanted) return;
      this.#wanted = null;
    }
    if (isOpen() && this.#settings) this.#set({ hold: this.#settings.hold, problem });
  }

  #without(why: string): void {
    if (this.#wanted) return this.#set({ hold: this.#wanted, problem: `${why} Your choice lasts until the app is closed or reloaded.` });
    const known = this.#settings?.hold;
    this.#set({ hold: known ?? DEFAULT_SETTINGS.hold, problem: `${why} This is ${known ? "the hold as it was last read" : "the usual hold"}.` });
  }

  #set({ hold, problem }: HoldState): void {
    const { hold: old, problem: oldProblem } = this.#state;
    const same = hold?.top === old?.top && hold?.front === old?.front;
    if (same && problem === oldProblem) return;
    this.#state = { hold: same ? old : hold, problem };
    for (const listener of [...this.#listeners]) listener();
  }
}
