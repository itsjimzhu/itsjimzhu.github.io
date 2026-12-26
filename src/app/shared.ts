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
}

const NOTHING: SharedState = { cube: null, cubeFailed: false, db: null, storageProblem: null };

export class Shared {
  #state = NOTHING;
  #listeners = new Set<() => void>();
  #open: OpenLab | null = null;
  #cubeUsed = false;
  /** Set while loading. `close` clears them, and what arrives after that is dropped. */
  #loadingCube: object | null = null;
  #openingDatabase: object | null = null;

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

  /** The same for the database. Once it was closed under the app, it stays closed. */
  needDatabase = (): void => {
    if (this.#state.db || this.#openingDatabase || this.#state.storageProblem?.code === "closed") return;
    const opening = (this.#openingDatabase = {});
    let current: IDBDatabase | null = null;
    this.#set({ storageProblem: null });
    const onClosed = () => {
      if (current && current === this.#state.db) this.#set({ db: null, storageProblem: new StorageError("closed") });
    };
    openDatabase({ onClosed }).then(
      (db) => {
        if (opening !== this.#openingDatabase) return db.close();
        this.#openingDatabase = null;
        current = db;
        this.#set({ db });
      },
      (error: unknown) => {
        if (opening !== this.#openingDatabase) return;
        this.#openingDatabase = null;
        this.#set({ storageProblem: error instanceof StorageError ? error : new StorageError("unavailable", error) });
      },
    );
  };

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
    this.#open = this.#loadingCube = this.#openingDatabase = null;
    this.#set(NOTHING);
    this.hold.reset();
  }

  #set(changes: Partial<SharedState>): void {
    this.#state = { ...this.#state, ...changes };
    for (const listener of [...this.#listeners]) listener();
  }
}
