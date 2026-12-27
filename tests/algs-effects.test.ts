// Expected effects come from tests/fixtures/synthetic/alg-effects.json. They were
// generated outside this project by rotating stickers in 3D, not with `cubing`. The
// algorithms are well known, made up or random. Only stickers that move are listed.
import { beforeAll, describe, expect, test } from "vitest";
import type { KPuzzle } from "cubing/kpuzzle";
import {
  algEffect,
  algOutcome,
  asHeld,
  asReported,
  effectBetween,
  invertEffect,
  sameEffect,
  stickerGoesTo,
  type Effect,
} from "../src/algs/effect";
import { toFaceTurns } from "../src/algs/faceTurns";
import { HOLDS, isHold, type Hold } from "../src/algs/hold";
import { pairEffect } from "../src/algs/pairs";
import { sticker, stickerName, stickerNames } from "../src/algs/stickers";
import type { Face } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState, statesEqual, toFacelets } from "../src/cube/state";
import { colourName, fromFacelets, random, read, scramble } from "./algs-helpers";
import fixture from "./fixtures/synthetic/alg-effects.json";
import facelets from "./fixtures/synthetic/facelets-after-moves.json";

const expected = fixture as unknown as { alg: string; movesCentres: boolean; stickers: Record<string, string> }[];
const WHITE_GREEN: Hold = { top: "U", front: "F" };
const ALL = [...stickerNames("edge"), ...stickerNames("corner")];

let cube: KPuzzle;
beforeAll(async () => {
  cube = await loadCube();
});

const effectOf = (text: string) => algEffect(cube, read(text));

function moved(effect: Effect): Record<string, string> {
  return Object.fromEntries(
    ALL.map((name) => [name, stickerName(stickerGoesTo(effect, sticker(name)))]).filter(([from, to]) => from !== to),
  );
}

describe("effects", () => {
  test("the reference covers algorithms that end with the centres moved", () => {
    expect(expected.filter(({ movesCentres }) => movesCentres).length).toBeGreaterThan(50);
    expect(expected.filter(({ movesCentres }) => !movesCentres).length).toBeGreaterThan(30);
  });

  test("every algorithm moves every sticker as the reference says", () => {
    for (const { alg, stickers } of expected) expect(moved(effectOf(alg)), alg).toEqual(stickers);
  });

  // Known by any cuber, without a program.
  test.each([
    ["M2 U M U2 M' U M2", { UF: "UR", UR: "UL", UL: "UF", FU: "RU", RU: "LU", LU: "FU" }],
    ["M2 U M2 U2 M2 U M2", { UF: "UB", UB: "UF", UR: "UL", UL: "UR", FU: "BU", BU: "FU", RU: "LU", LU: "RU" }],
    ["(R U R' U')6", {}],
    ["(R U)105", {}],
    ["x y2 z'", {}],
  ])("well known: %s", (alg, stickers) => {
    expect(moved(effectOf(alg))).toEqual(stickers);
  });

  test.each([
    ["M", "R L'"],
    ["E", "U D'"],
    ["S", "F' B"],
    ["r", "L"],
    ["Lw", "R"],
    ["u", "D"],
    ["d", "U"],
    ["f", "B"],
    ["b", "F"],
    ["r U", "L F"],
    ["x U", "F"],
    ["M U", "R L' B"],
  ])("relative to the centres, %s is %s", (alg, turns) => {
    expect(sameEffect(effectOf(alg), effectOf(turns))).toBe(true);
  });

  test("the effect between two states, from facelets made outside this project", () => {
    const states = facelets as Record<string, string>;
    for (const [alg, after] of Object.entries(states)) {
      if (!alg) continue;
      const done = effectBetween(cube, solvedState(cube), fromFacelets(cube, after));
      expect(moved(done), alg).toEqual(moved(effectOf(alg)));
      const undone = effectBetween(cube, fromFacelets(cube, after), solvedState(cube));
      expect(sameEffect(undone, invertEffect(done))).toBe(true);
    }
  });

  test("applying an effect to a scramble gives the state the turns give", () => {
    const start = scramble(cube, random(5));
    const end = applyMoves(start, ["R", "U2", "B'"]);
    const effect = asReported(cube, effectOf("R U2 B'"), WHITE_GREEN);
    expect(statesEqual(start.applyTransformation(effect), end)).toBe(true);
    expect(toFacelets(start.applyTransformation(effect))).toBe(toFacelets(end));
    expect(sameEffect(effectBetween(cube, start, end), effect)).toBe(true);
  });

  test("a state with moved centres is refused", () => {
    const solved = solvedState(cube);
    expect(() => effectBetween(cube, solved, solved.applyMove("M"))).toThrow("moved centres");
  });

  test("a small difference is not the same effect", () => {
    expect(sameEffect(effectOf("R"), effectOf("R'"))).toBe(false);
    expect(sameEffect(effectOf("(M' U)4"), effectOf("R R'"))).toBe(false); // edges flipped in place
    // Two corners twisted in place.
    expect(sameEffect(effectOf("(R' D' R D)2 U (D' R' D R)2 U'"), effectOf("R R'"))).toBe(false);
  });
});

test("an effect as the person sees it cannot be applied to the cube's state", () => {
  const solved = solvedState(cube);
  const effect = effectOf("R");
  const hold: Hold = { top: "D", front: "F" };
  // Checked by `tsc` in the build: an unused @ts-expect-error fails it.
  // @ts-expect-error by position, so the hold is missing
  const wrong = solved.applyTransformation(effect);
  // @ts-expect-error the same for a pair
  solved.applyTransformation(pairEffect(cube, { buffer: "UFR", first: "UBL", second: "UBR" }));
  // @ts-expect-error and for its inverse
  solved.applyTransformation(invertEffect(effect));
  const right = solved.applyTransformation(asReported(cube, effect, hold));
  expect(statesEqual(right, applyMoves(solved, ["L"]))).toBe(true);
  expect(statesEqual(wrong, right)).toBe(false);
});

test("whether an algorithm leaves the cube turned", () => {
  for (const { alg, movesCentres } of expected) expect(algOutcome(cube, read(alg)).endsTurned, alg).toBe(movesCentres);
  expect(algOutcome(cube, read("M2 M2")).endsTurned).toBe(false);
  expect(algOutcome(cube, read("r")).endsTurned).toBe(true);
});

describe("holds", () => {
  test("there are 24, and impossible ones are refused", () => {
    expect(new Set(HOLDS.map(({ top, front }) => top + front)).size).toBe(24);
    expect(isHold({ top: "D", front: "F" })).toBe(true);
    for (const front of ["U", "D"] as const) {
      expect(isHold({ top: "U", front })).toBe(false);
      expect(() => asReported(cube, effectOf("R"), { top: "U", front })).toThrow("A cube cannot have");
      expect(() => toFaceTurns(read("R"), { top: "U", front })).toThrow("A cube cannot have");
    }
  });

  test("in every hold, turning a face turns the centre that is there", () => {
    for (const hold of HOLDS) {
      for (const face of ["U", "R", "F", "D", "L", "B"]) {
        const centre = colourName(face, hold.top, hold.front) as Face;
        expect(sameEffect(asReported(cube, effectOf(face), hold), asReported(cube, effectOf(centre), WHITE_GREEN))).toBe(true);
        expect(toFaceTurns(read(face), hold).moves).toEqual([[centre]]);
      }
    }
  });

  test("the reference effects hold in all 24 holds, by colour", () => {
    for (const { alg, stickers } of expected.slice(0, 26)) {
      for (const hold of HOLDS) {
        const reported = asReported(cube, effectOf(alg), hold);
        const byColour = Object.fromEntries(
          Object.entries(stickers).map((names) =>
            names.map((name) => stickerName(sticker(colourName(name, hold.top, hold.front)))),
          ),
        );
        expect(moved(reported)).toEqual(byColour);
        expect(moved(asHeld(cube, reported, hold))).toEqual(stickers);
      }
    }
  });
});

describe("face turns", () => {
  const turnsOf = (text: string, hold = WHITE_GREEN) =>
    toFaceTurns(read(text), hold).moves.map((move) => move.join(" ")).join(" | ");

  // Worked out by hand.
  test.each([
    ["R U2 F'", "R | U U | F'"],
    ["U2'", "U' U'"],
    ["M", "R L'"],
    ["M2", "R R L' L'"],
    ["E'", "U' D"],
    ["S", "F' B"],
    ["r U", "L | F"],
    ["Rw' U", "L' | B"],
    ["x U", "F"],
    ["y F", "R"],
    ["z U", "L"],
    ["M U M'", "R L' | B | R' L"],
    ["[u: R]", "D | B | D'"],
    ["x y z", ""],
  ])("%s is reported as %s", (alg, turns) => {
    expect(turnsOf(alg)).toBe(turns);
  });

  test("another hold", () => {
    // Yellow on top and green in front puts the L centre on the right.
    expect(turnsOf("R U F M", { top: "D", front: "F" })).toBe("L | D | F | L R'");
  });

  test("the hold afterwards", () => {
    expect(toFaceTurns(read("R U"), WHITE_GREEN).endHold).toEqual(WHITE_GREEN);
    expect(toFaceTurns(read("x"), WHITE_GREEN).endHold).toEqual({ top: "F", front: "D" });
    expect(toFaceTurns(read("M"), WHITE_GREEN).endHold).toEqual({ top: "B", front: "U" });
  });

  test("the turns have the reference effect in every hold, one algorithm after another", () => {
    let state = scramble(cube, random(9));
    let hold = WHITE_GREEN;
    for (const { alg, movesCentres, stickers } of expected) {
      for (const from of [hold, HOLDS[alg.length % 24]]) {
        const { moves, endHold } = toFaceTurns(read(alg), from);
        const end = applyMoves(state, moves.flat());
        expect(moved(asHeld(cube, effectBetween(cube, state, end), from)), alg).toEqual(stickers);
        expect(endHold.top !== from.top || endHold.front !== from.front, alg).toBe(movesCentres);
        state = end;
        hold = endHold;
      }
    }
  });
});
