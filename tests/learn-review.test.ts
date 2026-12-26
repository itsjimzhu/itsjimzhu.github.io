// Every algorithm and time here is made up, or a well-known PLL.
import { describe, expect, test } from "vitest";
import { HOLDS, type Hold } from "../src/algs/hold";
import type { QuarterTurn } from "../src/cube/moves";
import { loadCube, toFacelets } from "../src/cube/state";
import { checkNotation, reviewTake, toSave, type SavedAlgorithm } from "../src/learn/review";
import { heldTurns, wordOf } from "../src/learn/words";
import { addAlgorithm, listAlgorithms } from "../src/storage/algorithms";
import { colourName, cycled, random, scramble } from "./algs-helpers";
import { BUFFERS, Rig, WHITE_GREEN, caseName, madeUpAlgs, moveEvents, takeOf, turnsOf } from "./learn-helpers";
import { Aa, freshBrowser, open } from "./storage-helpers";

const cube = await loadCube();
const review = (turns: readonly QuarterTurn[], saved: SavedAlgorithm[] = [], hold = WHITE_GREEN) =>
  reviewTake(cube, takeOf(cube, turns, undefined, hold), BUFFERS, saved);
const offerFor = (alg: string, saved: SavedAlgorithm[] = [], hold = WHITE_GREEN) => review(turnsOf(alg, hold), saved, hold).offer!;

const COMM = "[R U R', D]";
const NAME = offerFor(COMM).case;
const saved = (given: Partial<SavedAlgorithm>): SavedAlgorithm => ({ id: "a", case: NAME, text: null, faceTurns: null, hold: null, isMain: false, ...given });

describe("naming the pair", () => {
  const holds: Hold[] = [WHITE_GREEN, { top: "D", front: "F" }, { top: "F", front: "R" }, { top: "L", front: "U" }, { top: "B", front: "D" }];

  test.each(["UFR", "UF"] as const)("every pair of %s, in five holds, from a random state", (buffer) => {
    const algs = [...madeUpAlgs(cube, buffer).values()];
    expect(algs).toHaveLength(buffer === "UFR" ? 378 : 440);
    const next = random(3);
    for (const hold of holds) {
      const start = scramble(cube, next);
      for (const { pair, alg } of algs) {
        const take = takeOf(cube, turnsOf(alg, hold), start, hold);
        // The state it should lead to, worked out by moving colours.
        const stickers = [pair.buffer, pair.first, pair.second].map((name) => colourName(name, hold.top, hold.front));
        expect(toFacelets(take.end)).toBe(toFacelets(cycled(cube, start, stickers)));
        const { does, offer } = reviewTake(cube, take, BUFFERS, []);
        expect(does).toEqual({ kind: "pair", pair });
        expect(offer).toMatchObject({ case: caseName(pair), hold });
      }
    }
  }, 30_000);

  test("other buffers are used if they are set", () => {
    const take = takeOf(cube, turnsOf("M2 U M U2 M' U M2"));
    expect(reviewTake(cube, take, { edgeBuffer: "UR", cornerBuffer: "UFR" }, []).offer?.case).toBe("UR>UL>UF");
  });
});

describe("what is no pair has no offer", () => {
  test.each([
    ["nothing at all", "", { kind: "nothing" }],
    ["turns that cancel out", "R U U' R'", { kind: "nothing" }],
    ["edges that miss the buffer", "[y2: M2 U M U2 M' U M2]", { kind: "misses-buffer", pieces: "edge", cycle: ["UR", "UB", "UL"] }],
    ["corners that miss the buffer", `[y: ${Aa}]`, { kind: "misses-buffer", pieces: "corner", cycle: ["UBR", "UFL", "UBL"] }],
    ["twists", "(R' D' R D)2 U (D' R' D R)2 U'", { kind: "in-place", twistedCorners: ["UFR", "UBR"], flippedEdges: [] }],
    ["flips", "(M' U)4", { kind: "in-place", twistedCorners: [], flippedEdges: ["UB", "UL", "DF", "DB"] }],
    ["one turn", "R", { kind: "other", edges: 4, corners: 4 }],
    ["a pair and one more turn", `${COMM} U`, { kind: "other" }],
    ["two swaps", "M2 U M2 U2 M2 U M2", { kind: "other", edges: 4, corners: 0 }],
    ["a cycle that misses the buffer, and the buffer twisted", `[y: ${Aa}] (R' D' R D)2 U (D' R' D R)2 U'`, { kind: "other", edges: 0, corners: 4 }],
    ["a cycle and twists", "R U R' U R U2 R'", { kind: "other" }],
  ])("%s", (_name, alg, does) => {
    const result = review(alg ? turnsOf(alg) : []);
    expect(result.does).toMatchObject(does);
    expect(result.offer).toBeNull();
  });

  test("the inverse is another pair, not this one", () => {
    const { pair } = offerFor(COMM);
    expect(offerFor(`[D, R U R']`).pair).toEqual({ ...pair, first: pair.second, second: pair.first });
  });
});

describe("what is saved", () => {
  test("exactly the turns, by colour, with the cube's times", () => {
    const hold: Hold = { top: "D", front: "F" };
    const turns = turnsOf(COMM, hold);
    const save = toSave(cube, review(turns, [], hold).offer!, null);
    expect(save).toEqual({
      source: "cube", case: NAME, text: null, faceTurns: turns, turnMs: turns.map((_, i) => i * 90), turnTiming: "device", hold,
    });
  });

  test("unknown times stay unknown", () => {
    const turns = turnsOf(COMM);
    const moves = moveEvents(turns).map((move, i) => ({ ...move, deviceMs: i === 2 ? null : move.deviceMs, hostMoveMs: i === 2 ? null : move.hostMoveMs }));
    const { offer } = reviewTake(cube, { ...takeOf(cube, turns), moves }, BUFFERS, []);
    expect(offer).toMatchObject({ turnTiming: "uncertain" });
    expect(offer!.turnMs[2]).toBeNull();
    const drifting = moveEvents(turns).map((move, i) => ({ ...move, deviceMs: move.deviceMs! + i * 60 }));
    expect(reviewTake(cube, { ...takeOf(cube, turns), moves: drifting }, BUFFERS, []).offer).toMatchObject({ turnTiming: "uncertain" });
    const none = moves.map((move) => ({ ...move, deviceMs: null, hostMoveMs: null }));
    expect(reviewTake(cube, { ...takeOf(cube, turns), moves: none }, BUFFERS, []).offer).toMatchObject({ turnTiming: null });
  });

  test("turns that cancel out are kept, and counted", () => {
    const clean = turnsOf(COMM);
    const turns: QuarterTurn[] = [...clean.slice(0, 2), "B", "B'", ...clean.slice(2)];
    const { offer } = review(turns);
    expect(offer).toMatchObject({ case: NAME, faceTurns: turns, cancelling: 2 });
    expect(review(["L", "R", "L'", "R'", ...clean]).offer).toMatchObject({ cancelling: 4 });
    expect(review([...clean, "U", "U", "U", "U"]).offer).toMatchObject({ cancelling: 4 });
    expect(offerFor("[M', U2]").cancelling).toBe(0);
  });

  test("storage takes it, from the cube to the database and back", async () => {
    freshBrowser();
    const db = await open();
    const hold: Hold = { top: "F", front: "R" };
    for (const text of [null, COMM]) {
      const rig = new Rig(cube);
      rig.turnAll(["F", "L"]);
      rig.start(hold);
      rig.turnAll(turnsOf(COMM, hold));
      rig.done();
      const { offer } = reviewTake(cube, rig.view.take!, BUFFERS, await listAlgorithms(db));
      expect(offer!.saved).toHaveLength(text ? 1 : 0);
      expect(offer!.sameTurns).toHaveLength(text ? 1 : 0);
      const save = toSave(cube, offer!, text);
      const result = await addAlgorithm(db, cube, save);
      expect(result).toMatchObject({ ok: true, value: { ...save, isMain: text === null } });
    }
    const list = await listAlgorithms(db, NAME);
    expect(list).toHaveLength(2);
    for (const { faceTurns, turnMs, turnTiming } of list) {
      expect(faceTurns).toEqual(turnsOf(COMM, hold));
      expect(turnMs![0]).toBe(0);
      expect(turnTiming).toBe("device");
    }
    db.close();
  });
});

describe("algorithms that are already saved", () => {
  test("for this case, and with the same turns", () => {
    const same = saved({ id: "same", text: COMM });
    const main = saved({ id: "main", text: "[R U R' : [D, R U' R']]", isMain: true });
    const mainSame = saved({ id: "main-same", text: "R U R' D R U' R' D'", isMain: true });
    const other = saved({ id: "other", case: "UFR>UBL>UBR", text: Aa });
    const offer = offerFor(COMM, [same, main, mainSame, other]);
    expect(offer.saved.map(({ id }) => id)).toEqual(["same", "main", "main-same"]);
    expect(offer.sameTurns.map(({ id }) => id).slice(0, 1)).not.toEqual(["same"]);
    expect(offer.sameTurns.map(({ id }) => id)).toEqual(expect.arrayContaining(["same", "main-same"]));
  });

  test("one from the cube is compared by its turns, in its own hold", () => {
    const hold: Hold = { top: "L", front: "U" };
    const turns = saved({ faceTurns: turnsOf(COMM, hold), hold });
    expect(offerFor(COMM, [turns]).sameTurns).toHaveLength(1);
    expect(offerFor(COMM, [{ ...turns, hold: WHITE_GREEN }]).sameTurns).toHaveLength(0);
    // Its notation only has to do the same, so it says nothing about the turns.
    expect(offerFor(COMM, [saved({ text: COMM, faceTurns: turnsOf("D D D " + COMM), hold: WHITE_GREEN })]).sameTurns).toHaveLength(0);
  });

  test("the halves of a slice and of a half turn may come either way", () => {
    const text = saved({ case: offerFor("[M', U2]").case, text: "[M', U2]" });
    const turns = turnsOf("[M', U2]");
    // The core turned with the slice, but U is still U.
    const swapped = [turns[1], turns[0], ...turns.slice(2, 4).map((turn) => `${turn[0]}'`), ...turns.slice(4)] as QuarterTurn[];
    expect(review(swapped, [text]).offer!.sameTurns).toHaveLength(1);
  });
});

describe("notation that he types", () => {
  const { performed } = offerFor(COMM);

  test("with the same turns is as performed", () => {
    expect(checkNotation(cube, "[ R U R' ,D ]", performed)).toEqual({ ok: true, text: "[R U R', D]", asPerformed: true, endsTurned: false });
    expect(checkNotation(cube, "R U R' D R U' R' D'", performed)).toMatchObject({ asPerformed: true });
  });

  test("with the same effect only is allowed, and said to be different", () => {
    expect(checkNotation(cube, "[R U R', D] M M'", performed)).toMatchObject({ ok: true, asPerformed: true });
    expect(checkNotation(cube, "[R U R', D] (R U R' U')6", performed)).toMatchObject({ ok: true, asPerformed: false });
  });

  test("that leaves the cube turned is allowed with a warning", () => {
    expect(checkNotation(cube, "[R U R', D] y", performed)).toMatchObject({ ok: true, endsTurned: true });
  });

  test("with another effect, or none, is refused", () => {
    expect(checkNotation(cube, "[D, R U R']", performed)).toMatchObject({ ok: false, reason: "other-effect" });
    expect(checkNotation(cube, "[R U R', D] U", performed)).toMatchObject({ ok: false, reason: "other-effect" });
    for (const text of ["", "[R U R'", "hello", "R".repeat(2000), COMM + "U'".repeat(400)]) {
      expect(checkNotation(cube, text, performed)).toMatchObject({ ok: false, reason: "unreadable" });
    }
    // That last one is right, but its tidy form is too long to be read again.
    expect(() => toSave(cube, offerFor(COMM), "[D, R U R']")).toThrow("something other");
  });

  test("means the same in every hold", () => {
    for (const hold of HOLDS) expect(checkNotation(cube, COMM, offerFor(COMM, [], hold).performed)).toMatchObject({ ok: true, asPerformed: true });
  });
});

test("turns by place", () => {
  expect(heldTurns(["U", "F'", "R"], { top: "F", front: "U" })).toEqual(["F", "U'", "L"]);
  expect(wordOf(["R", "L'", "R"])).toEqual(wordOf(["L'", "R'", "R'"]));
  expect(wordOf(["R", "L'", "U", "U'", "L", "R'"])).toEqual([]);
});
