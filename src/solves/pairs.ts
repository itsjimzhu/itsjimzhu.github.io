/**
 * Which pairs were done in a solve, worked out afterwards from its turns.
 *
 * A stretch of turns is a pair if together they are one 3-cycle through a buffer. Many
 * algorithms contain a shorter 3-cycle, and 29 of the 818 built-in ones begin with one. So
 * the first match is not always right. Instead the turns are divided in the cheapest way:
 * as few turns as possible that fit no pair, and cuts where he paused.
 */
import type { Hold } from "../algs/hold";
import { pairLetters, type Lettering } from "../algs/lettering";
import { pairBetween, type Pair } from "../algs/pairs";
import type { QuarterTurn } from "../cube/moves";
import { applyMove, type CubeState, type KPuzzle } from "../cube/state";

/** A gap this long can be between two pairs. Within one, the middle gap was 88 ms on the owner's cube. */
const PAUSE_MS = 300;
/** In turns that fit no pair. */
const COST = { other: 3, otherCutWithoutPause: 10, pairAfterPause: -1, pairWithoutPause: 1 };

export interface SolvePart {
  /** Null for "Other": turns that fit no pair, such as a twist, a flip, parity or a mistake. */
  pair: Pair | null;
  letters: string | null;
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
  const pairOf = (from: number, to: number): Pair | null => {
    const kind = threePieces(states[from], states[to]);
    return kind && pairBetween(cube, states[from], states[to], options[kind], options.hold);
  };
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
        ? isPause(from) ? COST.pairAfterPause : COST.pairWithoutPause
        : COST.other + to - from + cutCost(from) + cutCost(to);
      if (best[from].cost + cost < cheapest.cost) cheapest = { cost: best[from].cost + cost, from, pair };
    }
    best.push(cheapest);
  }

  const parts: SolvePart[] = [];
  for (let to = turns.length; to > 0; to = best[to].from) {
    const { from, pair } = best[to];
    parts.unshift({
      pair, letters: pair && pairLetters(options.lettering, pair), from, to,
      turningMs: between(from, to - 1), gapMs: from === 0 ? null : between(from - 1, from),
    });
  }
  return parts;
}

/** The buffer to look at if exactly three pieces of one kind differ. Quick, because it is asked for every stretch. */
function threePieces(a: CubeState, b: CubeState): "edgeBuffer" | "cornerBuffer" | null {
  const count = (orbit: "EDGES" | "CORNERS") => {
    const [x, y] = [a.patternData[orbit], b.patternData[orbit]];
    let different = 0;
    for (let i = 0; i < x.pieces.length; i++) if (x.pieces[i] !== y.pieces[i] || x.orientation[i] !== y.orientation[i]) different++;
    return different;
  };
  const [edges, corners] = [count("EDGES"), count("CORNERS")];
  if (edges === 3 && corners === 0) return "edgeBuffer";
  return edges === 0 && corners === 3 ? "cornerBuffer" : null;
}
