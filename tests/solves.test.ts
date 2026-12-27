// Timed solves. Every cube, scramble and time here is made up. The algorithms are the built-in ones.
import { beforeAll, describe, expect, test } from "vitest";
import { effectBetween } from "../src/algs/effect";
import type { Hold } from "../src/algs/hold";
import { pairLetters } from "../src/algs/lettering";
import type { Pair } from "../src/algs/pairs";
import { invertMove, type OuterMove, type QuarterTurn } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState, statesEqual, toFacelets, type CubeState, type KPuzzle } from "../src/cube/state";
import { SimulatedCube } from "../src/device/simulated";
import { startTracking, track } from "../src/device/tracker";
import { findPairs, type SolvePart } from "../src/solves/pairs";
import { findPlace, makeScramble, randomTarget, type Scramble, type SolveKind } from "../src/solves/scramble";
import { createSolve, step, type Solve } from "../src/solves/solve";
import { loadBuiltIn, type BuiltIn } from "../src/storage/builtIn";
import { pairOfCase } from "../src/training/cases";
import { random, scramble as mixed } from "./algs-helpers";
import { FakeClock } from "./fake-clock";
import { turnsOf } from "./learn-helpers";
import { defaultLettering } from "./storage-helpers";

const HOLD: Hold = { top: "U", front: "L" };
const lettering = defaultLettering();
const OPTIONS = { edgeBuffer: "UF", cornerBuffer: "UFR", hold: HOLD, lettering };

let cube: KPuzzle;
let set: BuiltIn[];
beforeAll(async () => {
  cube = await loadCube();
  set = await loadBuiltIn();
});

const quarters = (move: OuterMove): QuarterTurn[] => (move.endsWith("2") ? Array(2).fill(move[0]) : [move as QuarterTurn]);

describe("a scramble", () => {
  test.each<SolveKind>(["edges", "corners", "full"])("%s: 50 from any state reach their target", async (kind) => {
    const next = random(7);
    const [lengths, times]: number[][] = [[], []];
    for (let i = 0; i < 50; i++) {
      const [start, target] = [mixed(cube, next), randomTarget(cube, kind, next)];
      const before = performance.now();
      const { moves } = await makeScramble(cube, start, target);
      times.push(performance.now() - before);
      lengths.push(moves.length);
      expect(statesEqual(applyMoves(start, moves), target)).toBe(true);
      const { EDGES, CORNERS } = target.patternData;
      const solved = solvedState(cube).patternData;
      expect([kind === "corners", kind === "edges"]).toEqual([same(EDGES, solved.EDGES), same(CORNERS, solved.CORNERS)]);
    }
    const [middle, longest] = [[...times].sort((a, b) => a - b)[25], Math.max(...times)].map(Math.round);
    console.log(`${kind}: ${Math.min(...lengths)} to ${Math.max(...lengths)} turns; first ${Math.round(times[0])} ms, middle ${middle} ms, longest ${longest} ms`);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(25);
  }, 60_000);

  test("following it: wrong turns, half turns and opposite faces", () => {
    const start = solvedState(cube);
    const scramble = pathOf(start, ["R", "U2", "L", "R'", "F'"]);
    const at = (...turns: OuterMove[]) => findPlace(scramble, applyMoves(start, turns));
    expect(at()).toEqual({ at: 0, next: "R", isFix: false });
    expect(at("R'")).toEqual({ at: 0, next: "R", isFix: true });
    expect(at("R", "D")).toEqual({ at: 1, next: "D'", isFix: true });
    expect(at("R", "D2")).toEqual({ at: 1, next: "D2", isFix: true });
    expect(at("R", "U'")).toEqual({ at: 1, next: "U'", isFix: false });
    expect(at("R", "U2")).toEqual({ at: 2, next: "L", isFix: false });
    expect(at("R", "U2", "R'")).toMatchObject({ next: "L" });
    expect(at("R", "U2", "L", "R'", "F'")).toEqual({ at: 5, next: null, isFix: false });
    expect(at("R", "F", "D")).toBeNull();
  });
});

describe("a solve", () => {
  test("from a scramble with mistakes to the times and the pairs, confirmed by the cube", async () => {
    const next = random(3);
    const { turns, target } = solutionOf([...pick("edge", 5, next), ...pick("corner", 4, next)]);
    const p = await person(target, mixed(cube, next));
    // A wrong turn, then back, and later several.
    p.turn("F");
    expect(p.solve.place).toEqual({ at: 0, next: "F'", isFix: true });
    p.turn("F'");
    const first = p.solve.scramble!;
    p.turn("F", "R", "U", "B");
    expect(p.solve).toMatchObject({ place: null, scramble: null, phase: "scrambling" });
    await p.scramble();
    expect(p.solve.scramble).not.toBe(first);
    p.finishScramble();
    expect(p.solve.phase).toBe("ready");

    // A turn before the memo has to be taken back.
    p.turn("U");
    expect(p.solve).toMatchObject({ phase: "scrambling", place: { next: "U'", isFix: true } });
    p.turn("U'");
    p.ask();
    p.act({ type: "start-memo", nowMs: p.clock.now() });
    p.clock.advance(30_000);
    const solveStart = p.clock.now();
    turns.forEach((turn, i) => {
      if (i > 0) p.clock.advance(gapBefore(i, turns, 90, 700));
      p.turnNow(turn.turn);
    });
    const spanMs = p.clock.now() - solveStart;
    expect(p.solve).toMatchObject({ phase: "done", solveStartedMs: solveStart });
    expect(p.solve.result).toMatchObject({ outcome: "solved", memoMs: 30_000, memoTiming: "host", spanMs, moveTiming: "device", confirmed: false });
    p.ask();
    const result = p.solve.result!;
    expect(result.confirmed).toBe(true);
    expect(result.moves.map(({ move }) => move)).toEqual(turns.map(({ turn }) => turn));
  });

  test("giving up", async () => {
    const { turns, target } = solutionOf(pick("edge", 3, random(5)));
    const p = await person(target, solvedState(cube));
    p.finishScramble();
    p.act({ type: "start-memo", nowMs: p.clock.now() });
    p.clock.advance(5000);
    turns.slice(0, 12).forEach(({ turn }) => p.turn(turn));
    p.act({ type: "give-up", nowMs: p.clock.now() });
    expect(p.solve).toMatchObject({ phase: "given-up", result: { outcome: "given-up", memoMs: 5100 } });
    expect(p.solve.result!.moves).toHaveLength(12);
  });

  test("turns that were lost end it", async () => {
    const { turns, target } = solutionOf(pick("edge", 3, random(5)));
    const p = await person(target, solvedState(cube));
    p.finishScramble();
    p.act({ type: "start-memo", nowMs: p.clock.now() });
    p.turn(turns[0].turn);
    p.device.loseNextMoves(1);
    p.turn(turns[1].turn, turns[2].turn);
    p.ask();
    p.turn(turns[3].turn);
    expect(p.solve).toMatchObject({ phase: "given-up", result: { outcome: "lost-track", moves: [] } });
  });
});

describe("the pairs of a solve", () => {
  test.each([
    ["edges", 5, 0],
    ["corners", 0, 3],
    ["full", 5, 3],
  ])("%s: each is named and timed, with pauses and without, five times", (_, edges, corners) => {
    const next = random(edges * 10 + corners);
    for (let i = 0; i < 5; i++) {
      const done = solutionOf([...traced("edge", edges, next), ...traced("corner", corners, next)]);
      expectParts(done, partsOf(done, 90, 700));
      // Where one ends can then be unclear.
      expect(partsOf(done, 90, 100).map(({ pair }) => pair)).toEqual(done.algs.map(({ pair }) => pair));
    }
  });

  test("an algorithm that begins with another pair is still one pair", () => {
    const names = ["UFR>UBL>LDB", "UFR>UFL>UBR", "UFR>FDR>RDB"];
    const done = solutionOf(names.map((name) => set.find((each) => each.case === name)!));
    expectParts(done, partsOf(done, 90, 700));
  });

  test("two pairs that share a letter are two, not the one cycle that they are together", () => {
    const done = solutionOf(["UFR>UBL>LDB", "UFR>LDB>RDF"].map((name) => set.find((each) => each.case === name)!));
    for (const between of [700, 100]) expect(partsOf(done, 90, between).map(({ pair }) => pair)).toEqual(done.algs.map(({ pair }) => pair));
  });

  test("a hesitation inside an algorithm, where it could be two pairs, and none before it", () => {
    const done = solutionOf(["UFR>UBL>LDB", "UFR>UFL>UBR"].map((name) => set.find((each) => each.case === name)!));
    const { algs, target, turns } = done;
    const second = turns.findIndex(({ alg }) => alg === 1);
    const moveMs = turns.map((_, i) => i * 90 + (i >= second + 8 ? 400 : 0));
    const parts = findPairs(cube, { start: target, turns: turns.map(({ turn }) => turn), moveMs }, OPTIONS);
    expect(parts.map(({ pair, home }) => ({ pair, home }))).toEqual(algs.map(({ pair }) => ({ pair, home: 2 })));
  });

  test("a wrong pair keeps its name, and so do the others", () => {
    const [first, wrong, last] = ["UFR>UBL>LDB", "UFR>UBR>FDR", "UFR>RDB>UFL"].map((name) => algOf(set.find((each) => each.case === name)!));
    const right = solutionOf([first, algOf(set.find((each) => each.case === "UFR>FDR>UBR")!), last]);
    const did = { ...solutionOf([first, wrong, last]), target: right.target };
    expect(partsOf(did, 90, 700).map(({ pair }) => pair)).toEqual([first, wrong, last].map(({ pair }) => pair));
  });

  test("a twist between two pairs is Other", () => {
    const [before, after] = ["UFR>DFR>LDB", "UFR>UBL>RDB"].map((name) => algOf(set.find((each) => each.case === name)!));
    // Twists UFR and UFL.
    const twist = { pair: null, text: "[U': [R' D' R D R' D' R, U]]" };
    const done = solutionOf([before, twist, after]);
    const parts = partsOf(done, 90, 700);
    expectParts(done, parts);
    expect(parts.map(({ pair }) => pair === null)).toEqual([false, true, false]);
    expect(parts[1].letters).toBeNull();
  });
});

// ---- Solves put together from algorithms

interface Alg {
  pair: Pair | null;
  text: string;
}
interface Solution {
  algs: Alg[];
  target: CubeState;
  turns: { turn: QuarterTurn; alg: number }[];
}

const algOf = ({ case: name, text }: BuiltIn): Alg => ({ pair: pairOfCase(name), text });
const pick = (kind: BuiltIn["kind"], count: number, next: () => number): BuiltIn[] => {
  const some = set.filter((each) => each.kind === kind);
  return Array.from({ length: count }, () => some[Math.floor(next() * some.length)]);
};

/** As in a real solve: no piece twice, so each pair solves two. */
function traced(kind: BuiltIn["kind"], count: number, next: () => number): BuiltIn[] {
  const pieces = (name: string) => name.split(">").slice(1).map((s) => [...s].sort().join(""));
  const used = new Set<string>();
  return Array.from({ length: count }, () => {
    const [one] = pick(kind, 1000, next).filter((each) => pieces(each.case).every((piece) => !used.has(piece)));
    for (const piece of pieces(one.case)) used.add(piece);
    return one;
  });
}

/** Turns that meet and cancel are not done, as in U U', and three of one are one the other way. */
function asDone(turns: QuarterTurn[]): QuarterTurn[] {
  const done: QuarterTurn[] = [];
  for (const turn of turns) {
    if (done.at(-1) === invertMove(turn)) done.pop();
    else if (done.at(-1) === turn && done.at(-2) === turn) done.splice(-2, 2, invertMove(turn) as QuarterTurn);
    else done.push(turn);
  }
  return done;
}

/** The state that these algorithms solve, and their turns as the cube reports them. */
function solutionOf(items: (BuiltIn | Alg)[]): Solution {
  const algs = items.map((item) => ("case" in item ? algOf(item) : item));
  const turns = algs.flatMap(({ text }, alg) => asDone(turnsOf(text, HOLD)).map((turn) => ({ turn, alg })));
  const target = applyMoves(solvedState(cube), turns.map(({ turn }) => invertMove(turn)).reverse());
  return { algs, target, turns };
}

const gapBefore = (i: number, turns: Solution["turns"], inside: number, between: number) => (turns[i].alg === turns[i - 1].alg ? inside : between);

function partsOf({ target, turns }: Solution, inside: number, between: number): SolvePart[] {
  let now = 0;
  const moveMs = turns.map((_, i) => (now += i === 0 ? 0 : gapBefore(i, turns, inside, between)));
  return findPairs(cube, { start: target, turns: turns.map(({ turn }) => turn), moveMs }, OPTIONS);
}

function expectParts({ algs, turns }: Solution, parts: SolvePart[]) {
  expect(parts).toEqual(
    algs.map(({ pair }, alg) => {
      const from = turns.findIndex((each) => each.alg === alg);
      const count = turns.filter((each) => each.alg === alg).length;
      return {
        pair, letters: pair && pairLetters(lettering, pair), home: pair ? 2 : 0, from, to: from + count,
        turningMs: (count - 1) * 90, gapMs: alg === 0 ? null : 700,
      };
    }),
  );
}

// ---- Someone with a simulated cube

const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
const pathOf = (start: CubeState, moves: OuterMove[]): Scramble => ({ moves, path: moves.reduce((path, move) => [...path, applyMoves(path.at(-1)!, [move])], [start]) });

async function person(target: CubeState, start: CubeState) {
  const clock = new FakeClock(1000);
  const device = new SimulatedCube({ cube, clock, facelets: toFacelets(start) });
  let tracking = startTracking(cube);
  let solve: Solve = createSolve({ cube, kind: "full", target, tracking });
  device.subscribe((event) => {
    tracking = track(tracking, event);
    solve = step(solve, { type: "cube", nowMs: clock.now(), tracking });
  });
  const p = {
    clock,
    device,
    get solve() {
      return solve;
    },
    act: (input: Parameters<typeof step>[1]) => void (solve = step(solve, input)),
    ask: () => void device.send("requestFacelets"),
    turnNow: (turn: QuarterTurn) => device.turn(turn),
    turn(...turns: QuarterTurn[]) {
      for (const turn of turns) {
        clock.advance(100);
        device.turn(turn);
      }
    },
    async scramble() {
      // Again if he went on turning meanwhile.
      while (solve.scrambleFrom) p.act({ type: "scramble", scramble: await makeScramble(cube, solve.scrambleFrom, target) });
    },
    finishScramble() {
      while (solve.place?.next) p.turn(...quarters(solve.place.next));
    },
  };
  await device.connect();
  p.ask();
  await p.scramble();
  return p;
}

test("the kinds differ in what they mix, and full solves can have parity", () => {
  const next = random(1);
  const parities = Array.from({ length: 40 }, () => isOdd(randomTarget(cube, "full", next).patternData.EDGES.pieces));
  expect(new Set(parities).size).toBe(2);
  for (const kind of ["edges", "corners"] as const) {
    for (let i = 0; i < 40; i++) {
      const { EDGES, CORNERS } = effectBetween(cube, solvedState(cube), randomTarget(cube, kind, next)).transformationData;
      expect(isOdd(EDGES.permutation) || isOdd(CORNERS.permutation)).toBe(false);
    }
  }
});

const isOdd = (pieces: readonly number[]) => pieces.reduce((n, piece, i) => n + pieces.slice(i).filter((other) => other < piece).length, 0) % 2 === 1;
