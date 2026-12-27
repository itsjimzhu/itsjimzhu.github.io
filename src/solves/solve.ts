/**
 * One timed solve, from the scramble to the last turn. A state machine without screens,
 * storage, Bluetooth, timers or clocks:
 *
 *     let solve = createSolve({ cube, kind, target: randomTarget(cube, kind), tracking });
 *     solve = step(solve, input);
 *
 * - Pass the tracking after every device event, and the user's actions.
 * - When `scrambleFrom` becomes another state, call `makeScramble(cube, scrambleFrom, target)`
 *   and pass what it gives as "scramble".
 * - Save a result only once it is `confirmed`: go on passing events until then. The regular
 *   checks of the cube's state are enough for that.
 *
 * The state is relative to the centres, so turning the whole cube changes nothing here.
 */
import { solvedState, statesEqual, type CubeState, type KPuzzle } from "../cube/state";
import { movesBetween, type Tracking } from "../device/tracker";
import type { MoveEvent } from "../device/types";
import { timeMoves, timeRecall, type MoveTimes, type Timing } from "../training/timing";
import { findPlace, type Place, type Scramble, type SolveKind } from "./scramble";

/** Times are "uncertain" if the clocks differ by more. A guess: a solve is long enough for them to drift. */
const CLOCK_TOLERANCE_MS = 1000;

/**
 * - "scrambling": he follows `place`, or waits for a scramble if that is null.
 * - "ready": the scramble is done. A turn now goes back to "scrambling".
 * - "memo": since the spacebar or a tap. His first turn starts "solving".
 * - "done": the cube is solved.
 * - "given-up": by him, or because turns were lost. There is a `result` if the memo had started.
 */
export type SolvePhase = "scrambling" | "ready" | "memo" | "solving" | "done" | "given-up";

export interface SolveResult extends MoveTimes {
  outcome: "solved" | "given-up" | "lost-track";
  /** From the start of the memo to the first turn, by the host's clock. */
  memoMs: number | null;
  memoTiming: Timing | null;
  /** The original events, in the order they were done. `spanMs` is the time of the solve. Empty if track was lost. */
  moves: readonly MoveEvent[];
  /** The cube's own state agrees with the turns, so none is missing. */
  confirmed: boolean;
}

/** Never changes: `step` gives a new one. */
export interface Solve {
  readonly cube: KPuzzle;
  readonly kind: SolveKind;
  readonly target: CubeState;
  readonly phase: SolvePhase;
  /** Not null if a scramble is wanted, from this state. */
  readonly scrambleFrom: CubeState | null;
  readonly scramble: Scramble | null;
  readonly place: Place | null;
  /** On the host's clock, for a running clock on the screen. */
  readonly memoStartedMs: number | null;
  readonly solveStartedMs: number | null;
  readonly result: SolveResult | null;
  /** The last known point before his first turn. */
  readonly from: Tracking | null;
  readonly tracking: Tracking | null;
  readonly memo: Pick<SolveResult, "memoMs" | "memoTiming">;
}

/** `nowMs` is `performance.now()`, the clock of `hostReceivedMs`. */
export type SolveInput =
  | { type: "cube"; nowMs: number; tracking: Tracking }
  | { type: "scramble"; scramble: Scramble }
  /** The spacebar or a tap. Does nothing unless "ready". */
  | { type: "start-memo"; nowMs: number }
  | { type: "give-up"; nowMs: number };

export interface SolveOptions {
  cube: KPuzzle;
  kind: SolveKind;
  target: CubeState;
  /** The tracking so far, or null if there is no cube yet. */
  tracking: Tracking | null;
}

export function createSolve({ cube, kind, target, tracking }: SolveOptions): Solve {
  return follow({
    cube, kind, target, tracking, phase: "scrambling", scrambleFrom: null, scramble: null, place: null,
    memoStartedMs: null, solveStartedMs: null, result: null, from: null, memo: { memoMs: null, memoTiming: null },
  });
}

export function step(solve: Solve, input: SolveInput): Solve {
  const { phase } = solve;
  switch (input.type) {
    case "scramble":
      return phase === "scrambling" ? follow({ ...solve, scramble: input.scramble, scrambleFrom: null }) : solve;
    case "start-memo":
      return phase === "ready" ? { ...solve, phase: "memo", memoStartedMs: input.nowMs, from: solve.tracking } : solve;
    case "give-up":
      if (phase === "solving") return finish(solve, "given-up");
      if (phase === "memo") {
        const memo = { memoMs: input.nowMs - solve.memoStartedMs!, memoTiming: "host" as const };
        // Without turns there is nothing for the cube to confirm.
        return { ...solve, phase: "given-up", result: { outcome: "given-up", ...memo, ...timeMoves([], CLOCK_TOLERANCE_MS), moves: [], confirmed: true } };
      }
      return phase === "done" ? solve : { ...solve, phase: "given-up", scrambleFrom: null };
    case "cube": {
      const now = { ...solve, tracking: input.tracking };
      if (phase === "scrambling" || phase === "ready") return follow(now);
      if (phase === "memo") return onMemo(now, input.nowMs);
      if (phase === "solving") return onSolving(now);
      return solve.result && !solve.result.confirmed ? confirm(now) : now;
    }
  }
}

const stateNow = ({ tracking }: Solve) => (tracking?.status === "synced" ? tracking.state : null);

function follow(solve: Solve): Solve {
  const state = stateNow(solve);
  if (!state || solve.scrambleFrom) return solve;
  if (statesEqual(state, solve.target)) return { ...solve, phase: "ready", place: null };
  const place = solve.scramble && findPlace(solve.scramble, state);
  return { ...solve, phase: "scrambling", place, ...(!place && { scramble: null, scrambleFrom: state }) };
}

function onMemo(solve: Solve, nowMs: number): Solve {
  const state = stateNow(solve);
  if (!state) return solve;
  // The latest point is the best one to start from, because the cube may have confirmed it.
  if (statesEqual(state, solve.target)) return { ...solve, from: solve.tracking };
  const link = movesBetween(solve.from!, solve.tracking!);
  const first = link.status === "incomplete" ? null : link.moves[0];
  const { recallMs, recallTiming } = timeRecall(
    solve.memoStartedMs!, first ? { hostMoveMs: first.hostMoveMs, processedMs: nowMs } : null, CLOCK_TOLERANCE_MS,
  );
  const memo = { memoMs: recallMs, memoTiming: recallTiming };
  return onSolving({ ...solve, phase: "solving", solveStartedMs: first?.hostMoveMs ?? nowMs, memo });
}

function onSolving(solve: Solve): Solve {
  const link = movesBetween(solve.from!, solve.tracking!);
  // These two can still come right.
  if (link.status === "incomplete") return link.reason === "not-synced" || link.reason === "awaiting-moves" ? solve : finish(solve, "lost-track");
  return statesEqual(solve.tracking!.state!, solvedState(solve.cube)) ? finish(solve, "solved") : solve;
}

function finish(solve: Solve, outcome: SolveResult["outcome"]): Solve {
  const link = movesBetween(solve.from!, solve.tracking!);
  const isLost = link.status === "incomplete";
  const moves = isLost ? [] : link.moves;
  return {
    ...solve,
    phase: outcome === "solved" ? "done" : "given-up",
    result: {
      outcome: isLost ? "lost-track" : outcome,
      ...solve.memo,
      ...timeMoves(moves, CLOCK_TOLERANCE_MS),
      moves,
      confirmed: link.status === "complete",
    },
  };
}

/** Turns after the end do not matter: the list still begins with those of the solve. */
function confirm(solve: Solve): Solve {
  const isComplete = movesBetween(solve.from!, solve.tracking!).status === "complete";
  return isComplete && solve.result!.outcome !== "lost-track" ? { ...solve, result: { ...solve.result!, confirmed: true } } : solve;
}
