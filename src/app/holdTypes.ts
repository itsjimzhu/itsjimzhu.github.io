/** How the cube is held: one setting for the whole app. src/app/hold.ts reads and saves it. */
import type { Hold } from "../algs/hold";

export type { Hold };

export interface HoldState {
  /** Null only for a moment, until the saved one has been read. Do not draw a cube before that. */
  hold: Hold | null;
  /** Why this is not what the user saved, or why his choice was not saved. For the screen. */
  problem: string | null;
}

export interface HoldController {
  /** The same object until something changes. */
  getState(): HoldState;
  /** Returns the function that stops it. */
  subscribe(listener: () => void): () => void;
  /** Shown at once and then saved. Also call it to confirm the hold as it is. It never throws. */
  choose(hold: Hold): void;
}
