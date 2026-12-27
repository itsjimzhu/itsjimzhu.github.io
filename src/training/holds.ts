/** Whether someone may hold the cube in another way than the app thinks. Pure. */
import { HOLDS, type Hold } from "../algs/hold";
import { pairTarget } from "../algs/pairs";
import { statesEqual, type CubeState, type KPuzzle } from "../cube/state";
import { pairOfCase } from "./cases";

/** The holds in which going from `start` to `end` is this case. Usually one or none. */
export function holdsFor(cube: KPuzzle, start: CubeState, end: CubeState, name: string): Hold[] {
  const pair = pairOfCase(name);
  return HOLDS.filter((hold) => statesEqual(start.applyTransformation(pairTarget(cube, pair, hold)), end));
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
