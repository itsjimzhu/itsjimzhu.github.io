/** A made-up `HoldController` for tests and screenshots, like fakeLab.ts. It saves nothing. */
import type { Hold, HoldController, HoldState } from "../../../app/holdTypes";

export interface FakeHold extends HoldController {
  /** Every hold chosen, in order. */
  readonly chosen: Hold[];
  set(changes: Partial<HoldState>): void;
}

/** White on top and green in front unless given, so that places have the cube's own names. */
export function createFakeHold(hold: Hold | null = { top: "U", front: "F" }): FakeHold {
  let state: HoldState = { hold, problem: null };
  const chosen: Hold[] = [];
  const listeners = new Set<() => void>();
  const set = (changes: Partial<HoldState>) => {
    state = { ...state, ...changes };
    for (const listener of listeners) listener();
  };
  return {
    chosen,
    set,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    choose(next) {
      chosen.push(next);
      set({ hold: next, problem: null });
    },
  };
}
