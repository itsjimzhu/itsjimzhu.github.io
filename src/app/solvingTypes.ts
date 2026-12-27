/** The contract between the screens for timed solves and the code behind them. */
import type { Hold } from "../algs/hold";
import type { LetteringScheme } from "../algs/lettering";
import type { SOLVE_OUTCOMES, Settings, SolveKind } from "../storage/types";

export { BUILT_IN_BUFFERS } from "../storage/builtIn";
export type { SolveKind };

/** What the first questions ask besides the solving orientation. */
export type Answers = Partial<Pick<Settings, "lettering" | "edgeBuffer" | "cornerBuffer">>;

/**
 * - "waiting": for the cube's state, a scramble or the saved settings.
 * - "scrambling": he follows `turns`.
 * - "ready": the scramble is done, and Space or a tap starts the memo.
 * - "memo" and "solving": the clock runs.
 * - "ended": there is a `result`.
 */
export type SolvingPhase = "waiting" | "scrambling" | "ready" | "memo" | "solving" | "ended";

/** An algorithm that he used and has not saved. */
export interface NewAlgorithm {
  /** The suggested notation. Null while it is looked for. */
  text: string | null;
  status: "new" | "saving" | "saved";
}

export interface PairTime {
  /** Null for turns that fit no pair. */
  letters: string | null;
  /** The letters, or such as "Parity BA", "Twist UFR, UFL", "Flip UF, UB" or "Other". */
  name: string;
  /** Counts pairs and "Other", as the review does. Null for the rest. */
  number: number | null;
  /** In a full solve, where its edges or its corners begin, and how long they took. */
  section: { kind: "edge" | "corner"; ms: number } | null;
  turningMs: number | null;
  /** Null before the first. */
  gapMs: number | null;
  /** Null if there is nothing to offer. It comes a moment after the result. */
  fresh: NewAlgorithm | null;
}

/** Times are in whole hundredths of a second, so that memo and solve add up to the total. */
export interface ResultView {
  outcome: (typeof SOLVE_OUTCOMES)[number];
  memoMs: number | null;
  solveMs: number | null;
  pairs: readonly PairTime[];
  /** After a DNF: the one change that would have solved it, or what is left, in short points. Null if there is nothing to say. */
  review: { title: string; items: readonly string[] } | null;
}

export interface SolvingState {
  phase: SolvingPhase;
  kind: SolveKind;
  /** Null until it is read. */
  hold: Hold | null;
  /** False if it is only the app's assumption. Then ask before the scramble. */
  holdChosen: boolean;
  /** He never chose letters, and never solved or practised with the default ones. Then ask before the scramble, after the orientation. */
  askLetters: boolean;
  /** The same for the buffers, after the letters. */
  askBuffers: boolean;
  lettering: LetteringScheme;
  /** The scramble, as he sees the turns. `at` of them are done. */
  turns: readonly string[];
  at: number;
  /** What to turn now. With `isFix` it takes back a wrong turn. */
  next: string | null;
  isFix: boolean;
  /** When the memo started, on the clock of `performance.now()`. */
  startedMs: number | null;
  result: ResultView | null;
  /** In plain English. */
  problem: string | null;
}

export interface SolvingActions {
  /** Also gives another scramble. Does nothing while the clock runs, or if it is chosen already. */
  setKind(kind: SolveKind): void;
  /** What Space and a tap do: start the memo, or give the next scramble after a solve. Otherwise nothing. */
  press(): void;
  /**
   * Saves the solving orientation, also to confirm it as it is, and shows the same scramble in it. Not while the clock runs. Never rejects.
   * On a first visit together with the other answers, so that whoever leaves halfway is asked all of them again.
   */
  saveHold(hold: Hold, answers?: Answers): Promise<void>;
  /** Ends a memo or solve as a DNF. Otherwise it does nothing. */
  giveUp(): void;
  /** Saves the new algorithm of the pair at this place in the result, beside his others. */
  saveNew(index: number): void;
}

/** Fits `useSyncExternalStore`, like `LabController`. */
export interface SolvingController {
  getState(): SolvingState;
  subscribe(listener: () => void): () => void;
  readonly actions: SolvingActions;
}

export const isRunning = ({ phase }: SolvingState): boolean => phase === "memo" || phase === "solving";
