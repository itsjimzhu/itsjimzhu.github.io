/** Whether someone may hold the cube in another way than the app thinks. Pure. */
import { HOLDS, type Hold } from "../algs/hold";
import { pairTarget } from "../algs/pairs";
import type { QuarterTurn } from "../cube/moves";
import { applyMove, statesEqual, type CubeState, type KPuzzle } from "../cube/state";
import { pairOfCase } from "./cases";

/** The holds in which going from `start` to `end` is this case. Usually one or none. */
export function holdsFor(cube: KPuzzle, start: CubeState, end: CubeState, name: string): Hold[] {
  const pair = pairOfCase(name);
  return HOLDS.filter((hold) => statesEqual(start.applyTransformation(pairTarget(cube, pair, hold)), end));
}

/**
 * The holds, other than `own`, in which the case was done at some point during these turns. He may
 * have turned on after it, because the app did not say that it was right.
 */
export function holdsAlong(cube: KPuzzle, start: CubeState, moves: readonly QuarterTurn[], name: string, own: Hold): Hold[] {
  let state = start;
  const states = moves.map((move) => (state = applyMove(state, move)));
  const targets = targetsOf(cube, name);
  return HOLDS.filter((hold, i) => {
    if (hold.top === own.top && hold.front === own.front) return false;
    const goal = start.applyTransformation(targets[i]);
    return states.some((each) => statesEqual(each, goal));
  });
}

const known = new WeakMap<KPuzzle, Map<string, ReturnType<typeof pairTarget>[]>>();

/** One for each of `HOLDS`. Kept, because the schedule needs them for every wrong attempt, each time. */
function targetsOf(cube: KPuzzle, name: string) {
  let byName = known.get(cube);
  if (!byName) known.set(cube, (byName = new Map()));
  let targets = byName.get(name);
  if (!targets) byName.set(name, (targets = HOLDS.map((hold) => pairTarget(cube, pairOfCase(name), hold))));
  return targets;
}

/** A wrong attempt. `holds` are those in which it would be right. */
export interface Misfit {
  /** The case that was asked. */
  name: string;
  holds: readonly Hold[];
  /** It was no pair at all in the hold that the app uses. */
  noPair: boolean;
}

/** Fewer than this in a row can be chance, or one wrong algorithm done again. */
export const MISFITS = 3;

/**
 * The one hold in which all of the latest wrong attempts in a row are right, or null. The same
 * mistake with one case again and again, such as its inverse, can look like another hold. So if
 * each was some pair in the hold that is used, they must be about different cases.
 */
export function likelyHold(misfits: readonly Misfit[]): Hold | null {
  const latest = misfits.slice(-MISFITS);
  const isSign = latest.some(({ noPair }) => noPair) || new Set(latest.map(({ name }) => name)).size === MISFITS;
  if (latest.length < MISFITS || !isSign) return null;
  const common = latest[0].holds.filter((hold) => latest.every(({ holds }) => holds.includes(hold)));
  return common.length === 1 ? common[0] : null;
}
