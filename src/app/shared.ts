/**
 * What the pages share: one controller with its cube, and one open database. Each is made
 * when a page first needs it, and kept until the app closes. Also the hold, for pages that
 * show a cube without needing the database.
 */
import { loadCube, type KPuzzle } from "../cube/state";
import { openDatabase, StorageError } from "../storage/database";
import { openLab, type OpenLab } from "./browser";
import { SharedHold } from "./hold";
import type { SmartCubeLab } from "./lab";

export interface SharedState {
  /** Null until it is loaded. */
  cube: { cube: KPuzzle; lab: SmartCubeLab } | null;
  cubeFailed: boolean;
  db: IDBDatabase | null;
  /**
   * Why there is no database. "closed" means that it was taken away while open, usually by a
   * newer version of the app in another tab, so only a reload helps.
   */
  storageProblem: StorageError | null;
  /** Opening takes long, most likely because another tab has the saved data open. It goes on. */
  storageSlow: boolean;
}

const NOTHING: SharedState = { cube: null, cubeFailed: false, db: null, storageProblem: null, storageSlow: false };

/** After this long he is told what to do. */
export const STORAGE_SLOW_MS = 4000;

export class Shared {
  #state = NOTHING;
  #listeners = new Set<() => void>();
  #open: OpenLab | null = null;
  #cubeUsed = false;
  /** Set while loading. `close` clears them, and what arrives after that is dropped. */
  #loadingCube: object | null = null;
  #openingDatabase: object | null = null;
  #slowTimer: ReturnType<typeof setTimeout> | undefined;
  /** During a round or a solve the database is never let go. */
  inRound = false;

  readonly hold = new SharedHold(this);

  getState = (): SharedState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Does nothing if it is there or on its way. After a failure it tries again. */
  needCube = (): void => {
    if (this.#open || this.#loadingCube) return;
    const loading = (this.#loadingCube = {});
    this.#set({ cubeFailed: false });
    loadCube().then(
      (cube) => {
        if (loading !== this.#loadingCube) return;
        this.#loadingCube = null;
        this.#open = openLab(cube);
        this.#open.useScreen(this.#cubeUsed);
        this.#set({ cube: { cube, lab: this.#open.lab } });
      },
      () => {
        if (loading !== this.#loadingCube) return;
        this.#loadingCube = null;
        this.#set({ cubeFailed: true });
      },
    );
  };

  /** The same for the database, but a problem stays on the screen until he tries again himself. */
  needDatabase = (): void => {
    if (this.#state.db || this.#openingDatabase || this.#state.storageProblem) return;
    const opening = (this.#openingDatabase = {});
    let current: IDBDatabase | null = null;
    this.#slowTimer = setTimeout(() => this.#set({ storageSlow: true }), STORAGE_SLOW_MS);
    const onClosed = () => {
      if (current && current === this.#state.db) this.#set({ db: null, storageProblem: new StorageError("closed") });
    };
    openDatabase({ onClosed }).then(
      (db) => {
        if (opening !== this.#openingDatabase) return db.close();
        this.#endOpening();
        current = db;
        this.#set({ db });
      },
      (error: unknown) => {
        if (opening !== this.#openingDatabase) return;
        this.#endOpening();
        this.#set({ storageProblem: error instanceof StorageError ? error : new StorageError("unavailable", error) });
      },
    );
  };

  retryDatabase = (): void => {
    this.#set({ storageProblem: null });
    this.needDatabase();
  };

  #endOpening(): void {
    clearTimeout(this.#slowTimer);
    this.#openingDatabase = null;
    this.#set({ storageSlow: false });
  }

  /**
   * A tab in the background that the browser freezes cannot answer another tab that wants to
   * update the database, and that one would wait for ever. So let go before, and open it again
   * when the tab is used. Pages start afresh then, so not if something would be lost.
   */
  followFreezing(): () => void {
    let letGo = false;
    const freeze = () => {
      const { db } = this.#state;
      // Whoever has something unsaved objects to this event, as when the tab is closed.
      if (!db || this.inRound || !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))) return;
      letGo = true;
      db.close();
      this.#set({ db: null });
    };
    const resume = () => {
      if (letGo) this.needDatabase();
      letGo = false;
    };
    document.addEventListener("freeze", freeze);
    document.addEventListener("resume", resume);
    return () => {
      document.removeEventListener("freeze", freeze);
      document.removeEventListener("resume", resume);
    };
  }

  /** Whether the page on the screen uses the cube. Only then is the screen kept awake. */
  setCubeUsed(used: boolean): void {
    this.#cubeUsed = used;
    this.#open?.useScreen(used);
  }

  /** The user left a page. A connected cube stays: see `SmartCubeLab.leavePage`. */
  leavePage(): void {
    this.#open?.lab.leavePage();
  }

  /** Lets go of everything. It can be used again after this, as React does when it checks effects. */
  close(): void {
    this.#open?.close();
    this.#state.db?.close();
    clearTimeout(this.#slowTimer);
    this.#open = this.#loadingCube = this.#openingDatabase = null;
    this.#set(NOTHING);
  }

  #set(changes: Partial<SharedState>): void {
    this.#state = { ...this.#state, ...changes };
    for (const listener of [...this.#listeners]) listener();
  }
}
