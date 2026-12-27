// Every algorithm here is made up, or well known.
import { describe, expect, test } from "vitest";
import type { QuarterTurn } from "../src/cube/moves";
import { loadCube } from "../src/cube/state";
import { MAX_RUNS, findBrackets, readings, type Bracket } from "../src/learn/brackets";
import { checkNotation, reviewTake, type SavedAlgorithm } from "../src/learn/review";
import { suggestNotation, writeTurns, type SearchOptions } from "../src/learn/suggest";
import { wordOf, type Word } from "../src/learn/words";
import { BUFFERS, WHITE_GREEN, madeUpAlgs, takeOf, turnsOf } from "./learn-helpers";

const cube = await loadCube();
const quick: SearchOptions = { pause: async () => {}, limitMs: 60_000 };

function offerOf(turns: readonly QuarterTurn[], saved: SavedAlgorithm[] = [], hold = WHITE_GREEN) {
  return reviewTake(cube, takeOf(cube, turns, undefined, hold), BUFFERS, saved).offer!;
}
const texts = async (alg: string) => (await suggestNotation(cube, offerOf(turnsOf(alg)), quick))!.list.map(({ text }) => text);

describe("commutators", () => {
  test.each([
    "[R U R', D]",
    "[D R: [U, R D R']]",
    "[M', U2]",
    "[B M B', D2]",
    "[F: [E, B2]]",
  ])("%s is found first from its turns", async (alg) => {
    expect((await texts(alg))[0]).toBe(alg);
  });

  test("the halves of a slice may arrive in either order", async () => {
    const turns = turnsOf("[F: [E, B2]]");
    const at = turns.findIndex((turn, i) => i > 0 && "UD".includes(turn[0]));
    const swapped = [...turns.slice(0, at), turns[at + 1], turns[at], ...turns.slice(at + 2)];
    expect(swapped).not.toEqual(turns);
    expect((await suggestNotation(cube, offerOf(swapped), quick))!.list[0].text).toBe("[F: [E, B2]]");
  });

  test("in another hold it is what he did in his hands", async () => {
    const hold = { top: "L", front: "U" } as const;
    const offer = offerOf(turnsOf("[D R: [U, R D R']]", hold), [], hold);
    expect((await suggestNotation(cube, offer, quick))!.list[0].text).toBe("[D R: [U, R D R']]");
  });

  test("wide moves are only an extra choice, at the end", async () => {
    const { list } = (await suggestNotation(cube, offerOf(turnsOf("[b: [M', B2]]")), quick))!;
    expect(list).toHaveLength(3);
    expect(list.map(({ wide }) => wide)).toEqual([false, false, true]);
    expect(list.map(({ text }) => /[urfdlb]/.test(text))).toEqual([false, false, true]);
    // Not if they only make it harder, such as [M E2, d2 M'].
    expect((await texts("[M, D2]")).join()).not.toMatch(/[urfdlb]/);
  });

  test("all of them, for every fortieth pair, do the same with the same turns", async () => {
    for (const buffer of ["UFR", "UF"] as const) {
      const algs = [...madeUpAlgs(cube, buffer).values()].filter((_, i) => i % 40 === 0);
      for (const { alg } of algs) {
        const offer = offerOf(turnsOf(alg));
        const { list, finished } = (await suggestNotation(cube, offer, quick))!;
        expect(finished).toBe(true);
        expect(list.length, alg).toBeGreaterThan(0);
        expect(list.length).toBeLessThanOrEqual(3);
        expect(new Set(list.map(({ text }) => text)).size).toBe(list.length);
        expect(list[0]).toMatchObject({ source: "bracket", wide: false });
        for (const { text } of list) {
          expect(checkNotation(cube, text, offer.performed), text).toMatchObject({ ok: true, text, asPerformed: true, endsTurned: false });
        }
      }
    }
  }, 30_000);
});

describe("without a commutator", () => {
  // A known edge cycle that is no single commutator as it is written.
  const PERM = "R U' R U R U R U' R' U' R2";

  test("the plain turns are given, as he holds the cube", async () => {
    const hold = { top: "D", front: "F" } as const;
    for (const held of [WHITE_GREEN, hold]) {
      const { list } = (await suggestNotation(cube, offerOf(turnsOf(PERM, held), [], held), quick))!;
      expect(list[0]).toEqual({ text: PERM, source: "turns", wide: false, endsTurned: false });
    }
  });

  test("turns that cancel out are written too", () => {
    expect(writeTurns(["R", "R'", "U", "U", "U", "F'", "F'"])).toBe("R R' U2 U F2");
    expect(writeTurns([])).toBe("");
  });

  test("more turns than can be written give nothing, and take no time", async () => {
    const turns = [...Array(130).fill(turnsOf("R U R' U'")).flat().slice(0, 504), ...turnsOf(PERM)] as QuarterTurn[];
    const offer = offerOf(turns);
    expect(offer).toBeTruthy();
    expect(offer.performed.word.length).toBeGreaterThan(MAX_RUNS);
    expect(await suggestNotation(cube, offer, quick)).toEqual({ list: [], finished: true });
  });
});

describe("a saved algorithm with the same turns", () => {
  const { case: name } = offerOf(turnsOf("[R U R', D]"));
  const saved = (text: string | null, given: Partial<SavedAlgorithm> = {}): SavedAlgorithm => ({
    id: text ?? "none", case: name, text, faceTurns: null, hold: null, isMain: false, ...given,
  });
  const suggest = async (list: SavedAlgorithm[]) => (await suggestNotation(cube, offerOf(turnsOf("[R U R', D]"), list), quick))!.list;

  test("gives its own text, the main one first", async () => {
    const list = await suggest([saved("(R U R') D (R U' R') D'"), saved("[R U R', D]", { isMain: true })]);
    expect(list.map(({ text, source }) => [text, source])).toEqual([["[R U R', D]", "saved"], ["(R U R') D (R U' R') D'", "saved"]]);
  });

  test("up to three of them, and one with wide moves is marked", async () => {
    const texts = ["[r M U R', D]", "[R U R', D]", "(R U R') D (R U' R') D'", "R U R' D R U' R' D'"];
    const list = await suggest(texts.map((text) => saved(text)));
    expect(list.map(({ text, wide }) => [text, wide])).toEqual([[texts[0], true], [texts[1], false], [texts[2], false]]);
  });

  test("warns if it leaves the cube turned", async () => {
    expect(await suggest([saved("[R U R', D] y")])).toEqual([{ text: "[R U R', D] y", source: "saved", wide: false, endsTurned: true }]);
  });

  test("is passed over if it has no text, or its text has other turns", async () => {
    const recorded = { faceTurns: turnsOf("[R U R', D]"), hold: WHITE_GREEN };
    for (const text of [null, "[R U R', D] (R U R' U')6"]) {
      expect((await suggest([saved(text, recorded)]))[0]).toMatchObject({ text: "[R U R', D]", source: "bracket" });
    }
  });
});

describe("time", () => {
  const offer = offerOf(turnsOf("[D R: [U, R D R']]"));

  test("it pauses after each slice, and stops at the limit with the best so far", async () => {
    let clock = 0;
    let since = 0;
    let longest = 0;
    let pauses = 0;
    const now = () => clock++;
    const pause = async () => {
      pauses += 1;
      longest = Math.max(longest, clock - since);
      since = clock;
    };
    const cut = (await suggestNotation(cube, offer, { now, pause, sliceMs: 5, limitMs: 20 }))!;
    expect(cut.finished).toBe(false);
    expect(cut.list.length).toBeGreaterThan(0);
    expect(pauses).toBeGreaterThanOrEqual(4);
    expect(pauses).toBeLessThanOrEqual(5);
    expect(longest).toBeLessThanOrEqual(7);
  });

  test("it can be stopped before and during the search", async () => {
    const stop = new AbortController();
    let pauses = 0;
    const pause = async () => {
      pauses += 1;
      if (pauses === 2) stop.abort();
    };
    expect(await suggestNotation(cube, offer, { signal: stop.signal, pause, sliceMs: 0.001 })).toBeNull();
    expect(pauses).toBe(2);
    expect(await suggestNotation(cube, offer, { signal: stop.signal, pause })).toBeNull();
    expect(pauses).toBe(2);
  });

  test("awkward turns do not take for ever", () => {
    const steps = (word: Word) => {
      const found = new Map<string, Bracket>();
      let count = 0;
      for (const _ of findBrackets(word, "edge", found)) count += 1;
      return count;
    };
    // Two opposite faces every time, which could each hide a slice.
    const both = wordOf(Array.from({ length: 30 }, (_, i) => (["R", "L", "L", "U", "D", "D"] as const)[i % 6]));
    expect(steps(both)).toBeLessThan(5000);
    const long = wordOf(Array.from({ length: MAX_RUNS + 1 }, (_, i) => (["R", "U"] as const)[i % 2]));
    expect(steps(long)).toBe(0);
  });

  const read = (word: Word, wides: boolean) => {
    const search = readings(word, wides);
    let result = search.next();
    while (!result.done) result = search.next();
    return result.value;
  };

  test("the turns as they are is always a reading", () => {
    const word = wordOf(Array.from({ length: 60 }, (_, i) => (["R", "L", "L", "U", "D", "D"] as const)[i % 6]));
    expect(read(word, true).length).toBeGreaterThan(0);
  });

  test("a reading leaves the cube as it was held", () => {
    // R L' alone would turn it if it were M.
    expect(read(wordOf(turnsOf("M U")), false)).toEqual([{ word: wordOf(turnsOf("M U")), cost: 3 }]);
    const both = read(wordOf(turnsOf("M U M'")), false);
    expect(both.map(({ cost }) => cost)).toEqual([3]);
    expect(both[0].word).toHaveLength(3);
    expect(both[0].word).not.toEqual(wordOf(turnsOf("M U M'")));
  });
});
