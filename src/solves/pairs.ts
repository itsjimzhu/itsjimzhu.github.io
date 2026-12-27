/**
 * Which pairs were done in a solve, worked out afterwards from its turns.
 *
 * A stretch of turns is a pair if together they are one 3-cycle through a buffer. Many
 * algorithms contain a shorter 3-cycle, and 29 of the 818 built-in ones begin with one. So
 * the first match is not always right. Instead the turns are divided in the cheapest way:
 * - As few turns as possible that fit no pair.
 * - If the cube ends solved, pairs that bring pieces home. Each right one brings two, or one at a
 *   new cycle. A 3-cycle that an algorithm only passes on its way rarely does. After a mistake
 *   this would only mislead, so then it is left out.
 * - Cuts where he paused.
 *
 * Two pairs in a row that share a letter, such as AB and BC, are together the cycle AC. So a long
 * stretch that can be cut into two whole pairs is never one.
 *
 * It knows no algorithms, so it does not matter which ones he uses.
 */
import type { Hold } from "../algs/hold";
import { pairLetters, type Lettering } from "../algs/lettering";
import { pairBetween, type Pair } from "../algs/pairs";
import type { QuarterTurn } from "../cube/moves";
import { applyMove, solvedState, statesEqual, type CubeState, type KPuzzle } from "../cube/state";

/** A gap this long can be between two pairs. Within one, the middle gap was 88 ms on the owner's cube. */
export const PAUSE_MS = 300;
/** Of the 818 built-in algorithms only one can be cut into two pairs, and it has 16 turns. Two pairs nearly always have more. */
const LONGEST_IF_TWO = 16;
/** More is several pairs, also if no two of them are a cycle. The longest built-in algorithm has 20. */
const LONGEST = 30;
/** In turns that fit no pair. `named` is for a twist, a flip or parity: less than for others, so that it is not taken together with a mistake beside it. */
const COST = { other: 3, named: -1, otherCutWithoutPause: 10, pairAfterPause: -1, pairWithoutPause: 1, notHome: 5 };

export interface SolvePart {
  /** Null for turns that fit no pair. Some of them, such as a twist, get a name in review.ts. */
  pair: Pair | null;
  letters: string | null;
  /** How many pieces it brought to where they belong, up to 2. Always 0 for "Other". */
  home: number;
  /** Its turns are those from `from` up to, but not including, `to`. */
  from: number;
  to: number;
  /** From its first turn to its last. Null if one of them has no time, as for the next. */
  turningMs: number | null;
  /** From the last turn before it. Null for the first part. */
  gapMs: number | null;
}

export interface SolveTurns {
  /** The cube before the first turn. */
  start: CubeState;
  turns: readonly QuarterTurn[];
  /** One for each turn, as in `SolveResult`. */
  moveMs: readonly (number | null)[];
}

export interface PairOptions {
  edgeBuffer: string;
  cornerBuffer: string;
  hold: Hold;
  lettering: Lettering;
}

export function findPairs(cube: KPuzzle, { start, turns, moveMs }: SolveTurns, options: PairOptions): SolvePart[] {
  const states = [start];
  for (const turn of turns) states.push(applyMove(states.at(-1)!, turn));
  const cycleOf = (from: number, to: number): Pair | null => {
    const kind = threePieces(states[from], states[to]);
    return kind && pairBetween(cube, states[from], states[to], options[kind], options.hold);
  };
  const isNamed = (from: number, to: number) => isTurnedOrParity(states[from], states[to]);
  const isTwo = (from: number, to: number) =>
    turns.slice(from + 1, to).some((_, i) => {
      const [a, b] = [[from, from + 1 + i], [from + 1 + i, to]] as const;
      return cycleOf(...a) ? cycleOf(...b) || isNamed(...b) : isNamed(...a) && cycleOf(...b);
    });
  const pairOf = (from: number, to: number): Pair | null => {
    const pair = to - from > LONGEST ? null : cycleOf(from, to);
    return pair && to - from > LONGEST_IF_TWO && isTwo(from, to) ? null : pair;
  };
  const solved = solvedState(cube);
  const isRight = statesEqual(states.at(-1)!, solved);
  const homeOf = (from: number, to: number) => Math.min(2, broughtHome(states[from], states[to], solved));
  const between = (from: number, to: number): number | null => {
    const [first, last] = [moveMs[from] ?? null, moveMs[to] ?? null];
    return first === null || last === null ? null : last - first;
  };
  const isPause = (at: number) => at === 0 || at === turns.length || (between(at - 1, at) ?? 0) >= PAUSE_MS;

  // The cheapest way to divide the turns up to each point, and where its last part starts.
  const best: { cost: number; from: number; pair: Pair | null }[] = [{ cost: 0, from: 0, pair: null }];
  for (let to = 1; to <= turns.length; to++) {
    let cheapest = { cost: Infinity, from: 0, pair: null as Pair | null };
    for (let from = 0; from < to; from++) {
      const pair = pairOf(from, to);
      const cutCost = (at: number) => (isPause(at) ? 0 : COST.otherCutWithoutPause);
      const cost = pair
        ? (isPause(from) ? COST.pairAfterPause : COST.pairWithoutPause) + (isRight ? COST.notHome * (2 - homeOf(from, to)) : 0)
        : (isNamed(from, to) ? COST.named : COST.other) + to - from + cutCost(from) + cutCost(to);
      if (best[from].cost + cost < cheapest.cost) cheapest = { cost: best[from].cost + cost, from, pair };
    }
    best.push(cheapest);
  }

  const parts: SolvePart[] = [];
  for (let to = turns.length; to > 0; to = best[to].from) {
    const { from, pair } = best[to];
    parts.unshift({
      pair, letters: pair && pairLetters(options.lettering, pair), home: pair ? homeOf(from, to) : 0, from, to,
      turningMs: between(from, to - 1), gapMs: from === 0 ? null : between(from - 1, from),
    });
  }
  return parts;
}

/** How many edges and corners are in another place, and how many are only turned in their own. Quick, because it is asked for every stretch. */
function changes(a: CubeState, b: CubeState) {
  const [edges, corners] = (["EDGES", "CORNERS"] as const).map((orbit) => {
    const [x, y] = [a.patternData[orbit], b.patternData[orbit]];
    let [moved, turned] = [0, 0];
    for (let i = 0; i < x.pieces.length; i++) {
      if (x.pieces[i] !== y.pieces[i]) moved++;
      else if (x.orientation[i] !== y.orientation[i]) turned++;
    }
    return { moved, turned };
  });
  return { edges, corners };
}

/** The buffer to look at if exactly three pieces of one kind differ. */
function threePieces(a: CubeState, b: CubeState): "edgeBuffer" | "cornerBuffer" | null {
  const { edges, corners } = changes(a, b);
  if (edges.turned + corners.turned > 0) return null;
  if (edges.moved === 3 && corners.moved === 0) return "edgeBuffer";
  return edges.moved === 0 && corners.moved === 3 ? "cornerBuffer" : null;
}

/** A twist, a flip or parity, as named in review.ts. */
function isTurnedOrParity(a: CubeState, b: CubeState): boolean {
  const { edges, corners } = changes(a, b);
  if (edges.turned + corners.turned === 0) return edges.moved === 2 && corners.moved === 2;
  if (edges.moved + corners.moved > 0) return false;
  return edges.turned === 0 ? corners.turned <= 3 : corners.turned === 0 && (edges.turned === 2 || edges.turned === 4);
}

/** How many pieces are where they belong after this, and were not before. */
export function broughtHome(before: CubeState, after: CubeState, solved: CubeState): number {
  let home = 0;
  for (const orbit of ["EDGES", "CORNERS"] as const) {
    const [x, y, z] = [before, after, solved].map(({ patternData }) => patternData[orbit]);
    const isHome = (now: typeof x, i: number) => now.pieces[i] === z.pieces[i] && now.orientation[i] === z.orientation[i];
    for (let i = 0; i < z.pieces.length; i++) if (isHome(y, i) && !isHome(x, i)) home++;
  }
  return home;
}
