// Shared by the algs tests. The expected results are built here by moving colours on a
// facelet string, without using anything from src/algs/.
import { CORNER_FACELETS, EDGE_FACELETS } from "../src/cube/facelets";
import { FACES, OUTER_MOVES, type Face } from "../src/cube/moves";
import { applyMoves, parseFacelets, solvedState, toFacelets, type CubeState, type KPuzzle } from "../src/cube/state";
import { parseAlg, type ParsedAlg } from "../src/algs/notation";

export function read(text: string): ParsedAlg {
  const result = parseAlg(text);
  if (!result.ok) throw new Error(`${text}: ${result.problem.message}`);
  return result.alg;
}

export function fromFacelets(cube: KPuzzle, facelets: string): CubeState {
  const result = parseFacelets(cube, facelets);
  if (!result.ok) throw new Error(result.problem.message);
  return result.state;
}

export function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

export function scramble(cube: KPuzzle, next: () => number): CubeState {
  const moves = Array.from({ length: 25 }, () => OUTER_MOVES[Math.floor(next() * 18)]);
  return applyMoves(solvedState(cube), moves);
}

/** The piece's facelets, starting at the named sticker. Corners go clockwise from it. */
export function faceletsFrom(name: string): number[] {
  const faces = (place: readonly number[]) => place.map((facelet) => FACES[Math.floor(facelet / 9)]);
  const place = [...EDGE_FACELETS, ...CORNER_FACELETS].find(
    (p) => faces(p).sort().join() === [...name].sort().join(),
  );
  if (!place) throw new Error(name);
  const first = faces(place).indexOf(name[0] as Face);
  return place.map((_, i) => place[(first + i) % place.length]);
}

/** Moves the colours at each named sticker to the next name, and the last to the first. */
export function cycleStickers(facelets: string, names: string[]): string {
  const after = [...facelets];
  names.forEach((name, i) => {
    const to = faceletsFrom(names[(i + 1) % names.length]);
    faceletsFrom(name).forEach((from, j) => (after[to[j]] = facelets[from]));
  });
  return after.join("");
}

export const cycled = (cube: KPuzzle, start: CubeState, ...cycles: string[][]): CubeState =>
  fromFacelets(cube, cycles.reduce(cycleStickers, toFacelets(start)));

const VECTORS: Record<Face, number[]> = {
  R: [1, 0, 0], L: [-1, 0, 0], U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1],
};

/** Translates a name in the person's hands to the cube's own name, from 3D directions. */
export function colourName(name: string, top: Face, front: Face): string {
  const [u, f] = [VECTORS[top], VECTORS[front]];
  const r = [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]];
  const faceAt = (v: number[]) => FACES.find((face) => VECTORS[face].every((x, i) => x === v[i]))!;
  const minus = (v: number[]) => v.map((x) => 0 - x);
  const seen: Record<string, Face> = {
    U: top, F: front, R: faceAt(r), D: faceAt(minus(u)), B: faceAt(minus(f)), L: faceAt(minus(r)),
  };
  return [...name].map((face) => seen[face]).join("");
}
