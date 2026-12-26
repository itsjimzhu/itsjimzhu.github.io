/**
 * Facelet strings: 54 letters, one per sticker, naming the face whose centre has
 * that colour.
 *
 * Order: faces U R F D L B, each read row by row as seen from outside the cube.
 * U is seen with B at the top, D with F at the top, and R F L B with U at the top.
 *
 *              0  1  2
 *              3  U  5
 *              6  7  8
 *   36 37 38  18 19 20   9 10 11  45 46 47
 *   39  L 41  21  F 23  12  R 14  48  B 50
 *   42 43 44  24 25 26  15 16 17  51 52 53
 *             27 28 29
 *             30  D 32
 *             33 34 35
 *
 * Frame: everything is relative to the centres, so centres never move. The cube
 * reports turns relative to its core, and rotating the whole cube changes nothing.
 */
import { FACES } from "./moves";

export const SOLVED_FACELETS = FACES.map((face) => face.repeat(9)).join("");

/**
 * Pieces in the order `cubing` uses for its 3x3x3 orbits. Each entry lists the
 * piece's facelet indexes, starting with its U/D sticker (F/B for middle edges).
 * Corners then go clockwise.
 */
export const EDGE_FACELETS: readonly (readonly number[])[] = [
  [7, 19], // UF
  [5, 10], // UR
  [1, 46], // UB
  [3, 37], // UL
  [28, 25], // DF
  [32, 16], // DR
  [34, 52], // DB
  [30, 43], // DL
  [23, 12], // FR
  [21, 41], // FL
  [48, 14], // BR
  [50, 39], // BL
];

export const CORNER_FACELETS: readonly (readonly number[])[] = [
  [8, 9, 20], // URF
  [2, 45, 11], // UBR
  [0, 36, 47], // ULB
  [6, 18, 38], // UFL
  [29, 26, 15], // DFR
  [27, 44, 24], // DLF
  [33, 53, 42], // DBL
  [35, 17, 51], // DRB
];

export type FaceletProblemCode =
  | "length"
  | "letter"
  | "centre"
  | "colour-count"
  | "impossible-piece"
  | "duplicate-piece"
  | "twisted-corner"
  | "flipped-edge"
  | "swapped-pieces";

export interface FaceletProblem {
  code: FaceletProblemCode;
  /** Plain English, suitable for the diagnostic screen. */
  message: string;
}

/** `pieces[i]` is the piece now in place i. `orientation[i]` is how far it is turned there. */
export interface Orbit {
  pieces: number[];
  orientation: number[];
}

export type PiecesResult =
  | { ok: true; edges: Orbit; corners: Orbit }
  | { ok: false; problem: FaceletProblem };

function fail(code: FaceletProblemCode, message: string): PiecesResult {
  return { ok: false, problem: { code, message } };
}

/**
 * A piece with orientation o in a place shows its sticker s at the place's
 * facelet (s + o) mod n.
 */
function readOrbit(facelets: string, places: readonly (readonly number[])[]): Orbit | string {
  const orbit: Orbit = { pieces: [], orientation: [] };
  for (const place of places) {
    const size = place.length;
    const seen = place.map((index) => facelets[index]);
    let match: { piece: number; turn: number } | null = null;
    for (let piece = 0; piece < places.length; piece++) {
      const colours = places[piece].map((index) => SOLVED_FACELETS[index]);
      for (let turn = 0; turn < size; turn++) {
        if (colours.every((colour, s) => seen[(s + turn) % size] === colour)) match = { piece, turn };
      }
    }
    if (!match) return seen.join("");
    orbit.pieces.push(match.piece);
    orbit.orientation.push(match.turn);
  }
  return orbit;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function isOddPermutation(pieces: number[]): boolean {
  let odd = false;
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) {
      if (pieces[i] > pieces[j]) odd = !odd;
    }
  }
  return odd;
}

/** Finds each piece, rejecting anything a cube cannot reach by turning its faces. */
export function readPieces(facelets: string): PiecesResult {
  if (facelets.length !== 54) {
    return fail("length", `Expected 54 stickers, got ${facelets.length}.`);
  }
  if (!/^[URFDLB]+$/.test(facelets)) {
    return fail("letter", "Stickers must be the letters U, R, F, D, L and B.");
  }
  for (const [index, face] of FACES.entries()) {
    if (facelets[index * 9 + 4] !== face) {
      return fail("centre", `The ${face} centre is marked ${facelets[index * 9 + 4]}.`);
    }
  }
  for (const face of FACES) {
    const count = facelets.split(face).length - 1;
    if (count !== 9) return fail("colour-count", `Expected 9 ${face} stickers, got ${count}.`);
  }

  const edges = readOrbit(facelets, EDGE_FACELETS);
  if (typeof edges === "string") return fail("impossible-piece", `No edge has the stickers ${edges}.`);
  const corners = readOrbit(facelets, CORNER_FACELETS);
  if (typeof corners === "string") {
    return fail("impossible-piece", `No corner has the stickers ${corners} in that order.`);
  }
  if (new Set(edges.pieces).size !== 12) return fail("duplicate-piece", "An edge appears twice.");
  if (new Set(corners.pieces).size !== 8) return fail("duplicate-piece", "A corner appears twice.");
  if (sum(corners.orientation) % 3 !== 0) return fail("twisted-corner", "A corner is twisted.");
  if (sum(edges.orientation) % 2 !== 0) return fail("flipped-edge", "An edge is flipped.");
  if (isOddPermutation(edges.pieces) !== isOddPermutation(corners.pieces)) {
    return fail("swapped-pieces", "Two pieces are swapped.");
  }
  return { ok: true, edges, corners };
}

export function writePieces(edges: Orbit, corners: Orbit): string {
  const facelets = [...SOLVED_FACELETS];
  for (const [orbit, places] of [
    [edges, EDGE_FACELETS],
    [corners, CORNER_FACELETS],
  ] as const) {
    places.forEach((place, i) => {
      places[orbit.pieces[i]].forEach((solvedIndex, s) => {
        facelets[place[(s + orbit.orientation[i]) % place.length]] = SOLVED_FACELETS[solvedIndex];
      });
    });
  }
  return facelets.join("");
}
