/**
 * Cube state, held as a `KPattern` from `cubing`. States are immutable: every
 * function returns a new one.
 *
 * Frame: relative to the centres (see facelets.ts). Only outer-face moves are
 * accepted here, because slices, wide moves and rotations would move the centres.
 *
 * Composition: moves act on the right. Doing A then B from state S gives S · A · B,
 * which is `applyMove(applyMove(s, a), b)`. For a transformation T from `cubing`,
 * S · T is `s.applyTransformation(t)`, and `t1.applyTransformation(t2)` is T1 · T2.
 */
import { KPattern, type KPuzzle } from "cubing/kpuzzle";
import { cube3x3x3 } from "cubing/puzzles";
import { readPieces, writePieces, type FaceletProblem } from "./facelets";
import { isOuterMove, type OuterMove } from "./moves";

export type CubeState = KPattern;
export type { KPuzzle };

export type ParseResult = { ok: true; state: CubeState } | { ok: false; problem: FaceletProblem };

/**
 * Loads the 3x3x3 definition, which `cubing` keeps in a separate chunk. Await it
 * once at startup; everything else here is synchronous.
 */
export async function loadCube(): Promise<KPuzzle> {
  return await cube3x3x3.kpuzzle();
}

export function solvedState(cube: KPuzzle): CubeState {
  return cube.defaultPattern();
}

/** Never throws: a bad string from a device is an expected result. */
export function parseFacelets(cube: KPuzzle, facelets: string): ParseResult {
  const pieces = readPieces(facelets);
  if (!pieces.ok) return pieces;
  const state = new KPattern(cube, {
    EDGES: pieces.edges,
    CORNERS: pieces.corners,
    CENTERS: cube.defaultPattern().patternData.CENTERS,
  });
  return { ok: true, state };
}

export function toFacelets(state: CubeState): string {
  const { EDGES, CORNERS, CENTERS } = state.patternData;
  if (CENTERS.pieces.some((piece, place) => piece !== place)) {
    throw new Error("This state has moved centres, so it is not in the centre-relative frame.");
  }
  return writePieces(EDGES, CORNERS);
}

export function applyMove(state: CubeState, move: OuterMove): CubeState {
  // `cubing` would also accept r, M or x, which leave the centre-relative frame.
  if (!isOuterMove(move)) throw new Error(`Not an outer-face move: ${String(move)}`);
  return state.applyMove(move);
}

export function applyMoves(state: CubeState, moves: readonly OuterMove[]): CubeState {
  return moves.reduce(applyMove, state);
}

/** Compares every piece's place and orientation. Centre twist is invisible and ignored. */
export function statesEqual(a: CubeState, b: CubeState): boolean {
  return a.isIdentical(b);
}
