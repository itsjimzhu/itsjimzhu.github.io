/**
 * What every page of the app gets. `App.tsx` gives it, and `docs/ARCHITECTURE.md` says how
 * the pages fit together. Page components live in `src/app/`, their screens in `src/ui/`.
 */
import type { KPuzzle } from "../cube/state";
import type { SmartCubeLab } from "./lab";
import type { PageName } from "./pages";

/** The ways out. These functions stay the same ones for as long as the app is open. */
export interface PageExit {
  /** Goes to the home page, unless a `beforeLeave` check says no. For the page's Home button. */
  leave(): void;
  /** Goes without asking. For the button that answers the page's own question. */
  leaveAnyway(): void;
  /**
   * Shows another page in place of this one, without asking. Back then leads home. `detail` goes
   * into the address after a slash: see `detailHere` in pages.ts.
   */
  goTo(page: PageName, detail?: string): void;
  /**
   * `check` is called when the user is about to leave, by the back gesture, `leave`, the menu or
   * another address, with the page he goes to. Return true to let him go. To keep him, return false after closing what is open,
   * or after showing a question that calls `leaveAnyway`.
   *
   * Returns the function that ends it: call it in the effect's cleanup. Of several checks the
   * newest is called first, and one that says no ends it. The app itself closes the address
   * prompt, before any check. A reload or closing the tab is not covered: see
   * `warnBeforeLosing` in browser.ts.
   */
  beforeLeave(check: (to: PageName) => boolean): () => void;
}

/** The cube, for a page that needs it. */
export interface CubeParts {
  /** From `loadCube`. */
  cube: KPuzzle;
  /**
   * The one controller of the app. The same cube stays connected from page to page, and it
   * may already be connected, or not be, when the page opens. Never close it. End what the
   * page started when it goes: `followCube(...).stop()` and `pauseChecks(...).resume()`.
   */
  lab: SmartCubeLab;
}

/** The saved data, for a page that needs it. */
export interface DatabaseParts {
  /**
   * Open for as long as the page is shown. Never close it. If the browser closes it, the app
   * shows that instead of the page.
   */
  db: IDBDatabase;
}

/** A page that needs everything, such as practice. Ask only for the parts you use. */
export interface PageProps extends CubeParts, DatabaseParts, PageExit {}
