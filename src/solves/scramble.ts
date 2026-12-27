/**
 * Scrambles from the cube's present state to one with only edges, only corners or
 * everything unsolved, and following one on the cube. Turns are by colour, as the cube
 * reports them: show them with src/algs/view.ts.
 */
import { KPattern, type KPuzzle } from "cubing/kpuzzle";
import { effectBetween } from "../algs/effect";
import { OUTER_MOVES, invertMove, isOuterMove, isQuarterTurn, type OuterMove } from "../cube/moves";
import { applyMove, solvedState, statesEqual, type CubeState } from "../cube/state";
import type { SolveKind } from "../storage/types";

export type { SolveKind };

/** Every state of the kind is equally likely. `random` gives 0 up to, but not including, 1. */
export function randomTarget(cube: KPuzzle, kind: SolveKind, random: () => number = Math.random): CubeState {
  const data = structuredClone(solvedState(cube).patternData);
  const below = (n: number) => Math.floor(random() * n);
  let isOdd = false;
  const swap = (pieces: number[], a: number, b: number) => {
    if (a === b) return;
    [pieces[a], pieces[b]] = [pieces[b], pieces[a]];
    isOdd = !isOdd;
  };
  const mix = ({ pieces, orientation }: { pieces: number[]; orientation: number[] }, ways: number) => {
    for (let i = pieces.length - 1; i > 0; i--) swap(pieces, i, below(i + 1));
    let sum = 0;
    for (let i = 1; i < orientation.length; i++) sum += orientation[i] = below(ways);
    orientation[0] = (ways - (sum % ways)) % ways;
  };
  if (kind !== "edges") mix(data.CORNERS, 3);
  if (kind !== "corners") mix(data.EDGES, 2);
  // Both kinds together must be an even permutation, so a kind that is mixed alone is even too.
  if (isOdd) swap((kind === "corners" ? data.CORNERS : data.EDGES).pieces, 0, 1);
  return new KPattern(cube, data);
}

export interface Scramble {
  moves: readonly OuterMove[];
  /** The states before the first turn, after it, and so on. The last one is the target. */
  path: readonly CubeState[];
}

/**
 * At most about 21 turns. The solver is loaded when this is first called, and runs in a
 * worker. Rejects if it cannot be loaded.
 */
export async function makeScramble(cube: KPuzzle, start: CubeState, target: CubeState): Promise<Scramble> {
  const { experimentalSolve3x3x3IgnoringCenters: solve, setSearchDebug } = await import("cubing/search");
  setSearchDebug({ logPerf: false });
  // What solves the way back from the target to the start also leads from the start to the target.
  const alg = await solve(solvedState(cube).applyTransformation(effectBetween(cube, target, start)));
  const moves = alg.toString().split(" ").filter(Boolean);
  if (!moves.every(isOuterMove)) throw new Error("The solver gave something other than turns of the outer faces.");
  const path = [start];
  for (const move of moves) path.push(applyMove(path.at(-1)!, move));
  if (!statesEqual(path.at(-1)!, target)) throw new Error("The scramble does not lead to its target.");
  return { moves, path };
}

export interface Place {
  /** How many turns of the scramble are done. */
  at: number;
  /** What to turn now. In the middle of a half turn, the other quarter. Null when the scramble is done. */
  next: OuterMove | null;
  /** `next` is not in the scramble: it puts a wrong turn right. */
  isFix: boolean;
}

const QUARTERS = OUTER_MOVES.filter(isQuarterTurn);
const HALVES = OUTER_MOVES.filter((move) => !isQuarterTurn(move));

/** Where the cube is in the scramble. Null if it is more than one turn off: make a new scramble. */
export function findPlace({ moves, path }: Scramble, state: CubeState): Place | null {
  const on = path.findIndex((each) => statesEqual(each, state));
  if (on >= 0) return { at: on, next: moves[on] ?? null, isFix: false };

  const isAfter = (at: number, move: OuterMove) => statesEqual(applyMove(path[at], move), state);
  for (const [at, move] of moves.entries()) {
    const half = move.endsWith("2") && QUARTERS.find((turn) => turn[0] === move[0] && isAfter(at, turn));
    if (half) return { at, next: half, isFix: false };
  }
  for (const wrong of [QUARTERS, HALVES]) {
    // From the end, so that of two opposite faces done in the other order only the missing one is asked for.
    for (let at = moves.length; at >= 0; at--) {
      const move = wrong.find((each) => isAfter(at, each));
      if (move) return { at, next: invertMove(move), isFix: true };
    }
  }
  return null;
}
