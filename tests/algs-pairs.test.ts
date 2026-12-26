// Expected states are made by moving colours on a facelet string (see algs-helpers.ts).
import { beforeAll, describe, expect, test } from "vitest";
import type { KPuzzle } from "cubing/kpuzzle";
import { algEffect, sameEffect, invertEffect } from "../src/algs/effect";
import { HOLDS, type Hold } from "../src/algs/hold";
import { DEFAULT_SCHEME, pairFromLetters, pairLetters, readLettering, type Lettering, type LetteringScheme } from "../src/algs/lettering";
import { isLegalPair, legalPairs, namePair, pairBetween, pairEffect, pairTarget, type Pair } from "../src/algs/pairs";
import { findSticker, sticker, stickerName, stickerNames } from "../src/algs/stickers";
import { applyMoves, loadCube, solvedState, statesEqual, toFacelets, type CubeState } from "../src/cube/state";
import { colourName, cycled, random, read, scramble } from "./algs-helpers";

const WHITE_GREEN: Hold = { top: "U", front: "F" };
const SOME_HOLDS: Hold[] = [WHITE_GREEN, { top: "D", front: "F" }, { top: "F", front: "R" }, { top: "L", front: "B" }];

let cube: KPuzzle;
beforeAll(async () => {
  cube = await loadCube();
});

function lettering(scheme: LetteringScheme = DEFAULT_SCHEME): Lettering {
  const result = readLettering(scheme);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.lettering;
}

const named = (alg: string, buffer: string) => {
  const pair = namePair(cube, algEffect(cube, read(alg)), buffer);
  return pair && [pair.first, pair.second];
};

/** The state after doing this pair in this hold. */
const after = (start: CubeState, { buffer, first, second }: Pair, { top, front }: Hold) =>
  cycled(cube, start, [buffer, first, second].map((name) => colourName(name, top, front)));

describe("stickers", () => {
  test("names are read in any order and written as in the spec", () => {
    expect(sticker("ULB")).toEqual(sticker("UBL"));
    expect(stickerName(sticker("RFU"))).toBe("RUF");
    expect(sticker("UBL")).not.toEqual(sticker("BUL"));
    for (const [kind, scheme] of Object.entries(DEFAULT_SCHEME)) {
      expect(stickerNames(kind as "edge" | "corner").sort()).toEqual(Object.keys(scheme).sort());
    }
    for (const name of ["", "U", "UD", "UU", "UFB", "ufr", "UFRB", "constructor"]) expect(findSticker(name)).toBeNull();
  });
});

describe.each([["UFR", 378], ["UF", 440]] as const)("every pair from %s", (buffer, total) => {
  const pairs = legalPairs(buffer);

  test(`there are ${total}, all with different targets, and BA is the inverse of AB`, () => {
    expect(pairs).toHaveLength(total);
    const solved = solvedState(cube);
    const targets = pairs.map((pair) => toFacelets(solved.applyTransformation(pairTarget(cube, pair, WHITE_GREEN))));
    expect(new Set(targets).size).toBe(total);
    for (const pair of pairs) {
      const back = { buffer, first: pair.second, second: pair.first };
      expect(sameEffect(pairEffect(cube, back), invertEffect(pairEffect(cube, pair)))).toBe(true);
    }
  });

  test("targets and names are right from random states in several holds", () => {
    const next = random(total);
    for (const hold of SOME_HOLDS) {
      for (const pair of pairs) {
        const start = scramble(cube, next);
        const end = after(start, pair, hold);
        expect(statesEqual(start.applyTransformation(pairTarget(cube, pair, hold)), end)).toBe(true);
        expect(pairBetween(cube, start, end, buffer, hold)).toEqual(pair);
        // Undoing it is the inverse pair, never the pair itself.
        expect(pairBetween(cube, end, start, buffer, hold)).toEqual({ buffer, first: pair.second, second: pair.first });
      }
    }
  });
});

test("one pair in all 24 holds, and a wrong hold gives a wrong name", () => {
  const pair = { buffer: "UFR", first: "UBL", second: "FDR" };
  const start = scramble(cube, random(24));
  for (const hold of HOLDS) {
    const end = after(start, pair, hold);
    expect(pairBetween(cube, start, end, "UFR", hold)).toEqual(pair);
    if (hold.top !== "U" || hold.front !== "F") {
      expect(pairBetween(cube, start, end, "UFR", WHITE_GREEN)).not.toEqual(pair);
    }
  }
});

describe("well-known algorithms", () => {
  // The two A-perms and two U-perms, whose cycles are in any list of PLLs.
  test.each([
    ["x R' U R' D2 R U' R' D2 R2 x'", "UFR", ["UBL", "UBR"]],
    ["x R2 D2 R U R' D2 R U' R x'", "UFR", ["UBR", "UBL"]],
    ["M2 U M U2 M' U M2", "UF", ["UR", "UL"]],
    ["M2 U' M U2 M' U' M2", "UF", ["UL", "UR"]],
  ])("%s from %s", (alg, buffer, pair) => {
    expect(named(alg, buffer)).toEqual(pair);
  });

  test("another buffer names the same cycle from there", () => {
    expect(named("M2 U M U2 M' U M2", "UR")).toEqual(["UL", "UF"]);
    expect(named("M2 U M U2 M' U M2", "RU")).toEqual(["LU", "FU"]);
  });

  test.each([
    ["nothing", "R R'"],
    ["H-perm: two swaps", "M2 U M2 U2 M2 U M2"],
    ["T-perm: a swap of each kind", "R U R' U' R' F R2 U' R' U' R U R' F'"],
    ["flips in place", "(M' U)4"],
    ["twists in place", "(R' D' R D)2 U (D' R' D R)2 U'"],
    ["Sune: a cycle with twists elsewhere", "R U R' U R U2 R'"],
    ["one turn", "R"],
    ["a cycle that avoids both buffers", "[y2: M2 U M U2 M' U M2]"],
  ])("not a pair: %s", (_name, alg) => {
    for (const buffer of ["UFR", "UF"]) expect(named(alg, buffer)).toBeNull();
  });
});

describe("near misses from a random state", () => {
  const cases: [string, string, string[][]][] = [
    ["corner cycle that avoids the buffer", "UFR", [["UBL", "UBR", "FDR"]]],
    ["edge cycle that avoids the buffer", "UF", [["UB", "UR", "FR"]]],
    ["corner cycle plus an edge cycle", "UFR", [["UFR", "UBL", "UBR"], ["UB", "UR", "FR"]]],
    ["corner cycle plus another", "UFR", [["UFR", "UBL", "UBR"], ["DFR", "DFL", "DBL"]]],
    // Turning a piece in place moves its stickers round to each other.
    ["corner cycle plus two twists", "UFR", [["UFR", "UBL", "UBR"], ["DFR", "FDR", "RDF"], ["DFL", "FDL", "LDF"]]],
    ["edge cycle plus two flips", "UF", [["UF", "UB", "UR"], ["DF", "FD"], ["DB", "BD"]]],
    ["edge cycle plus two swaps", "UF", [["UF", "UB", "UR"], ["DF", "DB"], ["DR", "DL"]]],
    ["edge 5-cycle", "UF", [["UF", "UB", "UR", "DF", "DB"]]],
    ["two swaps with the buffer", "UFR", [["UFR", "UBL"], ["DFR", "DFL"]]],
  ];
  test.each(cases)("%s", (_name, buffer, cycles) => {
    const start = scramble(cube, random(7));
    const end = cycled(cube, start, ...cycles);
    expect(statesEqual(start, end)).toBe(false);
    expect(pairBetween(cube, start, end, buffer, WHITE_GREEN)).toBeNull();
  });

  test("a pair with one stray turn", () => {
    const start = scramble(cube, random(8));
    const pair = { buffer: "UF", first: "UB", second: "UR" };
    const end = applyMoves(after(start, pair, WHITE_GREEN), ["D"]);
    expect(pairBetween(cube, start, end, "UF", WHITE_GREEN)).toBeNull();
  });
});

test("illegal pairs are refused", () => {
  const illegal = [
    ["UFR", "FUR", "UBL"],
    ["UFR", "UBL", "LUB"],
    ["UFR", "UBL", "UBL"],
    ["UFR", "UB", "UR"],
    ["UFR", "UBL", "XYZ"],
  ];
  for (const [buffer, first, second] of illegal) {
    expect(isLegalPair({ buffer, first, second })).toBe(false);
    expect(() => pairEffect(cube, { buffer, first, second })).toThrow();
  }
});

describe("lettering", () => {
  test("the default scheme, checked against the spec's examples", () => {
    const letters = lettering();
    expect(["UB", "FU", "RU", "BU", "LU", "DF", "DL"].map(letters.letterOf).join("")).toBe("AEIMQUX");
    expect(["UBL", "UFR", "FUL", "RUF", "BUR", "LUB", "DFL", "DBL"].map(letters.letterOf).join("")).toBe("ACEIMQUX");
    expect(letters.letterOf("ULB")).toBe("A");
    expect(letters.stickerFor("corner", "h")).toBe("FDL");
    expect(letters.stickerFor("edge", "H")).toBe("FL");
    expect(letters.stickerFor("edge", "Z")).toBeNull();
    expect(() => letters.letterOf("UD")).toThrow("No such sticker");
  });

  test("all 48 default letters, copied by hand from docs/SPEC.md", () => {
    const spec = {
      edge: {
        A: "UB", B: "UR", C: "UF", D: "UL",
        E: "FU", F: "FR", G: "FD", H: "FL",
        I: "RU", J: "RB", K: "RD", L: "RF",
        M: "BU", N: "BL", O: "BD", P: "BR",
        Q: "LU", R: "LF", S: "LD", T: "LB",
        U: "DF", V: "DR", W: "DB", X: "DL",
      },
      corner: {
        A: "UBL", B: "UBR", C: "UFR", D: "UFL",
        E: "FUL", F: "FUR", G: "FDR", H: "FDL",
        I: "RUF", J: "RUB", K: "RDB", L: "RDF",
        M: "BUR", N: "BUL", O: "BDL", P: "BDR",
        Q: "LUB", R: "LUF", S: "LDF", T: "LDB",
        U: "DFL", V: "DFR", W: "DBR", X: "DBL",
      },
    };
    const letters = lettering();
    for (const kind of ["edge", "corner"] as const) {
      const entries = Object.entries(spec[kind]);
      expect(entries).toHaveLength(24);
      for (const [letter, name] of entries) {
        expect(letters.letterOf(name), name).toBe(letter);
        expect(letters.stickerFor(kind, letter), `${kind} ${letter}`).toBe(name);
      }
    }
  });

  test("letters to pairs and back, for every legal pair", () => {
    const letters = lettering();
    for (const buffer of ["UFR", "UF"]) {
      const pairs = legalPairs(buffer);
      for (const pair of pairs) expect(pairFromLetters(letters, buffer, pairLetters(letters, pair))).toEqual(pair);
      expect(new Set(pairs.map((pair) => pairLetters(letters, pair))).size).toBe(pairs.length);
    }
    expect(pairFromLetters(letters, "UFR", "HU")).toBeNull(); // both on the DFL corner
    expect(pairFromLetters(letters, "UFR", "AC")).toBeNull(); // C is the buffer
    for (const text of ["", "A", "ABD", "A?"]) expect(pairFromLetters(letters, "UFR", text)).toBeNull();
  });

  test("a custom scheme works, with names in any order", () => {
    const { UBL: _, ...corner } = DEFAULT_SCHEME.corner;
    const custom = lettering({ ...DEFAULT_SCHEME, corner: { ...corner, ULB: "\u00C9" } });
    expect(custom.letterOf("UBL")).toBe("\u00C9");
    expect(custom.stickerFor("corner", "\u00E9")).toBe("UBL");
    expect(custom.stickerFor("corner", "A")).toBeNull();
  });

  test("every gap, duplicate and bad entry is listed", () => {
    const { UB: _, ...edge } = DEFAULT_SCHEME.edge;
    const result = readLettering({
      edge: { ...edge, UR: " ", FU: "f", UFR: "Z" },
      corner: { ...DEFAULT_SCHEME.corner, ULB: "Y", DFL: "UU" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toHaveLength(6);
    expect(result.problems).toEqual(
      expect.arrayContaining([
        { code: "unknown-sticker", kind: "edge", sticker: "UFR" },
        { code: "missing-letter", kind: "edge", sticker: "UB" },
        { code: "missing-letter", kind: "edge", sticker: "UR" },
        { code: "duplicate-letter", kind: "edge", letter: "F", stickers: expect.arrayContaining(["FU", "FR"]) },
        { code: "repeated-sticker", kind: "corner", sticker: "UBL" },
        { code: "not-one-character", kind: "corner", sticker: "DFL", letter: "UU" },
      ]),
    );
  });
});
