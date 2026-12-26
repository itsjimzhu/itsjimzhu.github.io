/**
 * 3-style pairs. The pair A, B from a buffer is the cycle buffer > A > B: the piece in
 * the buffer goes to A, the piece at A to B, and the piece at B to the buffer.
 *
 * Pairs use sticker names, not letters, so changing the lettering never changes them.
 * The names are positions as the person holds the cube, so judging what the cube
 * reports always needs the hold.
 */
import { KTransformation, type KPuzzle } from "cubing/kpuzzle";
import type { CubeState } from "../cube/state";
import {
  ORBIT,
  asHeld,
  asReported,
  effectBetween,
  sameEffect,
  stickerGoesTo,
  type CubeEffect,
  type HeldEffect,
} from "./effect";
import type { Hold } from "./hold";
import { findSticker, samePiece, sticker, stickerName, stickerNames, stickersPer, type Sticker } from "./stickers";

export interface Pair {
  buffer: string;
  first: string;
  second: string;
}

function areThreePieces([a, b, c]: Sticker[]): boolean {
  return a.kind === b.kind && b.kind === c.kind && !samePiece(a, b) && !samePiece(b, c) && !samePiece(a, c);
}

/** True if the names are stickers of three different pieces of one kind. */
export function isLegalPair({ buffer, first, second }: Pair): boolean {
  const stickers = [buffer, first, second].map(findSticker);
  return stickers.every((s) => s !== null) && areThreePieces(stickers);
}

/**
 * What the pair should do, seen by the person doing it. Throws unless the pair is legal.
 * This is not what to apply to the cube's state: that depends on the hold, so use `pairTarget`.
 */
export function pairEffect(cube: KPuzzle, { buffer, first, second }: Pair): HeldEffect {
  const cycle = [buffer, first, second].map(sticker);
  if (!areThreePieces(cycle)) throw new Error(`Not three different pieces of one kind: ${buffer} ${first} ${second}`);
  const { kind } = cycle[0];
  const size = stickersPer(kind);
  const data = structuredClone(cube.identityTransformation().transformationData);
  cycle.forEach((from, i) => {
    const to = cycle[(i + 1) % 3];
    data[ORBIT[kind]].permutation[to.place] = from.place;
    data[ORBIT[kind]].orientationDelta[to.place] = (to.index - from.index + size) % size;
  });
  return new KTransformation(cube, data) as unknown as HeldEffect;
}

/** The pair this does from the buffer, or null if it is anything else, however slightly. */
export function namePair(cube: KPuzzle, effect: HeldEffect, buffer: string): Pair | null {
  const start = sticker(buffer);
  const first = stickerGoesTo(effect, start);
  const second = stickerGoesTo(effect, first);
  if (!areThreePieces([start, first, second])) return null;
  const pair = { buffer: stickerName(start), first: stickerName(first), second: stickerName(second) };
  return sameEffect(effect, pairEffect(cube, pair)) ? pair : null;
}

/** Every legal pair for a buffer: 378 for a corner, 440 for an edge. */
export function legalPairs(buffer: string): Pair[] {
  const start = sticker(buffer);
  const names = stickerNames(start.kind);
  return names
    .flatMap((first) => names.map((second) => ({ buffer: stickerName(start), first, second })))
    .filter(isLegalPair);
}

/** What the cube should report for a pair. The state to wait for is `start.applyTransformation(target)`. */
export function pairTarget(cube: KPuzzle, pair: Pair, hold: Hold): CubeEffect {
  return asReported(cube, pairEffect(cube, pair), hold);
}

/** Which pair took the cube from one state to another, or null. */
export function pairBetween(
  cube: KPuzzle,
  start: CubeState,
  end: CubeState,
  buffer: string,
  hold: Hold,
): Pair | null {
  return namePair(cube, asHeld(cube, effectBetween(cube, start, end), hold), buffer);
}
