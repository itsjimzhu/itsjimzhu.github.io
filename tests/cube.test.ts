// Expected facelets come from tests/fixtures/synthetic/facelets-after-moves.json.
// They were generated outside this project by rotating stickers in 3D, and matched
// against two Python cube libraries (magiccube 1.2.0 and pycuber 0.2.2).
import { beforeAll, describe, expect, test } from "vitest";
import type { KPuzzle } from "cubing/kpuzzle";
import { SOLVED_FACELETS, readPieces, type FaceletProblemCode } from "../src/cube/facelets";
import { OUTER_MOVES, invertMove, isOuterMove, isQuarterTurn, type OuterMove } from "../src/cube/moves";
import {
  applyMove,
  applyMoves,
  loadCube,
  parseFacelets,
  solvedState,
  statesEqual,
  toFacelets,
  type CubeState,
} from "../src/cube/state";
import reference from "./fixtures/synthetic/facelets-after-moves.json";

const expected: Record<string, string> = reference;
const sequences = Object.keys(expected);
const scrambles = sequences.filter((alg) => alg.split(" ").length === 25);

let cube: KPuzzle;
beforeAll(async () => {
  cube = await loadCube();
});

function parse(facelets: string): CubeState {
  const result = parseFacelets(cube, facelets);
  if (!result.ok) throw new Error(result.problem.message);
  return result.state;
}

function split(alg: string): OuterMove[] {
  return alg.split(" ").filter(Boolean).map((move) => {
    if (!isOuterMove(move)) throw new Error(move);
    return move;
  });
}

function swap(facelets: string, pairs: [number, number][]): string {
  const letters = [...facelets];
  for (const [a, b] of pairs) [letters[a], letters[b]] = [letters[b], letters[a]];
  return letters.join("");
}

describe("moves", () => {
  test("there are 18 outer moves and the reference covers them all", () => {
    expect(new Set(OUTER_MOVES).size).toBe(18);
    expect(OUTER_MOVES.every((move) => move in expected)).toBe(true);
    expect(scrambles).toHaveLength(3);
  });

  test("slices, wide moves, rotations and odd spellings are not outer moves", () => {
    for (const text of ["", "M", "r", "Rw", "x", "R3", "R2'", "R ", "u"]) {
      expect(isOuterMove(text)).toBe(false);
    }
    expect(isQuarterTurn("R2")).toBe(false);
    expect(isQuarterTurn("R'")).toBe(true);
  });

  test("applyMove refuses a wide move even if the types are bypassed", () => {
    expect(() => applyMove(solvedState(cube), "r" as OuterMove)).toThrow("Not an outer-face move");
  });
});

describe("state", () => {
  test("solved", () => {
    expect(SOLVED_FACELETS).toBe(expected[""]);
    expect(toFacelets(solvedState(cube))).toBe(expected[""]);
    expect(statesEqual(parse(expected[""]), solvedState(cube))).toBe(true);
  });

  test.each(sequences)("from solved: %s", (alg) => {
    const state = applyMoves(solvedState(cube), split(alg));
    expect(toFacelets(state)).toBe(expected[alg]);
    expect(statesEqual(parse(expected[alg]), state)).toBe(true);
  });

  test("moves continue correctly from a parsed scramble", () => {
    for (const alg of scrambles) {
      const moves = split(alg);
      // Undo the scramble from its parsed facelets, comparing with each shorter prefix.
      let state = parse(expected[alg]);
      for (let i = moves.length - 1; i >= 0; i--) {
        state = applyMove(state, invertMove(moves[i]));
        expect(statesEqual(state, applyMoves(solvedState(cube), moves.slice(0, i)))).toBe(true);
      }
      expect(toFacelets(state)).toBe(expected[""]);
    }
  });

  test.each(OUTER_MOVES)("%s then its inverse restores a scramble", (move) => {
    const start = parse(expected[scrambles[0]]);
    const turned = applyMove(start, move);
    expect(statesEqual(turned, start)).toBe(false);
    expect(statesEqual(applyMove(turned, invertMove(move)), start)).toBe(true);
    expect(toFacelets(start)).toBe(expected[scrambles[0]]);
  });

  test("scrambled facelets survive a round trip", () => {
    for (const alg of scrambles) expect(toFacelets(parse(expected[alg]))).toBe(expected[alg]);
  });

  test("composition acts on the right", () => {
    const start = parse(expected[scrambles[1]]);
    const f = cube.moveToTransformation("F");
    const r = cube.moveToTransformation("R");
    const fThenR = applyMove(applyMove(start, "F"), "R");
    expect(statesEqual(start.applyTransformation(f.applyTransformation(r)), fThenR)).toBe(true);
    expect(statesEqual(applyMove(applyMove(start, "R"), "F"), fThenR)).toBe(false);
  });

  test("a state with moved centres is refused, not silently converted", () => {
    expect(() => toFacelets(solvedState(cube).applyMove("M"))).toThrow("moved centres");
  });
});

describe("bad facelets", () => {
  const s = SOLVED_FACELETS;
  const cases: [string, FaceletProblemCode, string][] = [
    ["empty", "length", ""],
    ["too short", "length", s.slice(1)],
    ["2x2 string", "length", "UUUURRRRFFFFDDDDLLLLBBBB"],
    ["too long", "length", `${s}U`],
    ["lower case", "letter", s.toLowerCase()],
    ["unknown letter", "letter", `X${s.slice(1)}`],
    ["swapped centres", "centre", swap(s, [[4, 13]])],
    ["ten of one colour", "colour-count", `R${s.slice(1)}`],
    ["edge with two F stickers", "impossible-piece", swap(s, [[7, 25]])],
    // Exchange the R and F stickers of URF: the colours now run anticlockwise.
    ["mirrored corner", "impossible-piece", swap(s, [[9, 20]])],
    // UF and DB become UB and DF, which already exist elsewhere.
    ["same edge twice", "duplicate-piece", swap(s, [[19, 52]])],
    // UBR and UFL become URF and ULB, which already exist elsewhere. The colour counts,
    // twist and parity stay right, so only the duplicate check can reject this.
    ["same corner twice", "duplicate-piece", swap(s, [[45, 11], [11, 18], [18, 38]])],
    // URF turned clockwise in place: U shows on R, R on F and F on U.
    ["one corner twisted", "twisted-corner", swap(swap(s, [[8, 20]]), [[9, 20]])],
    ["one edge flipped", "flipped-edge", swap(s, [[7, 19]])],
    ["two edges swapped", "swapped-pieces", swap(s, [[19, 10]])],
    ["two corners swapped", "swapped-pieces", swap(s, [[9, 18], [20, 38]])],
  ];

  test.each(cases)("%s: %s", (_name, code, facelets) => {
    const result = readPieces(facelets);
    expect(result).toMatchObject({ ok: false, problem: { code } });
    expect(parseFacelets(cube, facelets).ok).toBe(false);
  });

  test("the same faults are found on a scrambled cube", () => {
    const facelets = expected[scrambles[2]];
    expect(readPieces(swap(facelets, [[5, 10]]))).toMatchObject({ problem: { code: "flipped-edge" } });
    const twisted = [...facelets];
    [twisted[8], twisted[9], twisted[20]] = [facelets[20], facelets[8], facelets[9]];
    expect(readPieces(twisted.join(""))).toMatchObject({ problem: { code: "twisted-corner" } });
  });

  test("legal multi-piece changes are accepted", () => {
    // Flipping two edges is reachable; flipping one is not.
    expect(readPieces(swap(s, [[7, 19], [5, 10]])).ok).toBe(true);
  });
});
