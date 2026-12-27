// The review of a solve in words. Every solve and time here is made up. The pairs' algorithms are the built-in ones.
import { expect, test } from "vitest";
import type { Hold } from "../src/algs/hold";
import { SCHEMES, readLettering, type LetteringScheme } from "../src/algs/lettering";
import { invertMove, type QuarterTurn } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState } from "../src/cube/state";
import { reviewSolve } from "../src/solves/review";
import type { SolveKind } from "../src/solves/scramble";
import { loadBuiltIn } from "../src/storage/builtIn";
import { turnsOf } from "./learn-helpers";
import { defaultLettering } from "./storage-helpers";

const HOLD: Hold = { top: "U", front: "L" };
const OPTIONS = { edgeBuffer: "UF", cornerBuffer: "UFR", hold: HOLD, lettering: defaultLettering() };
const cube = await loadCube();
const set = await loadBuiltIn();
/** The turns of a pair's algorithm. Those that meet and cancel are not done, as in U U'. */
const pair = (name: string) =>
  turnsOf(set.find((each) => each.case === name)!.text, HOLD).reduce<QuarterTurn[]>((done, turn) => (done.at(-1) === invertMove(turn) ? done.slice(0, -1) : [...done, turn]), []);

// Corners: AT, DB, GK and the inverse and a neighbour of DB. Edges: BJ.
const [AT, DB, BD, DM, GK] = ["UFR>UBL>LDB", "UFR>UFL>UBR", "UFR>UBR>UFL", "UFR>UFL>BUR", "UFR>FDR>RDB"].map(pair);
const KG = pair("UFR>RDB>FDR");
const BJ = pair("UF>UR>RB");
const TWIST = turnsOf("[U': [R' D' R D R' D' R, U]]", HOLD);
const FLIP = turnsOf("M' U M' U M' U2 M U M U M U2", HOLD);
/** Swaps UFR with UBR, and UF with UR. */
const PARITY = turnsOf("R U R' F' R U R' U' R' F R2 U' R' U'", HOLD);
const back = (turns: QuarterTurn[]) => turns.map(invertMove).reverse() as QuarterTurn[];

/** Does these on a cube that the others would have solved, 90 ms for each turn and 700 ms between two steps. */
function review(did: QuarterTurn[][], right: QuarterTurn[][], kind: SolveKind = "full", options = OPTIONS) {
  let now = 0;
  const moveMs = did.flatMap((turns, step) => turns.map((_, i) => (now += step + i === 0 ? 0 : i === 0 ? 700 : 90)));
  return reviewSolve(cube, kind, { start: applyMoves(solvedState(cube), back(right.flat())), turns: did.flat(), moveMs }, options);
}
const sentence = (did: QuarterTurn[][], right: QuarterTurn[][]) => review(did, right).sentence;

test("a right solve: parity, a twist and a flip have names, and edges and corners have their times", () => {
  const steps = [BJ, FLIP, PARITY, AT, TWIST];
  const { parts, sentence } = review(steps, steps);
  expect(sentence).toBeNull();
  expect(parts.map(({ name, number }) => [name, number])).toEqual([["BJ", 1], [expect.stringMatching(/^Flip U., U.$/), null], ["Parity BB", null], ["AT", 2], ["Twist UFR, UFL", null]]);
  const time = (all: QuarterTurn[][]) => all.reduce((ms, turns) => ms + (turns.length - 1) * 90 + 700, 0);
  expect(parts.map(({ section }) => section)).toEqual([{ kind: "edge", ms: time([BJ, FLIP, PARITY]) - 700 }, null, null, { kind: "corner", ms: time([AT, TWIST]) }, null]);
  // A late flip starts no second heading.
  const late = [BJ, AT, FLIP, DB];
  expect(review(late, late).parts.map(({ section }) => section)).toEqual([{ kind: "edge", ms: time([BJ]) - 700 }, { kind: "corner", ms: time([AT, FLIP, DB]) }, null, null]);
  expect(review([AT, DB], [AT, DB], "corners").parts.map(({ section }) => section)).toEqual([null, null]);
});

test("after a DNF: one sentence for each sort of mistake", () => {
  const right = [BJ, AT, DB, GK];
  expect(sentence([BJ, AT, BD, GK], right)).toBe("Pair 3 was BD. DB would have solved it.");
  expect(sentence([BJ, AT, DM, GK], right)).toBe("Pair 3 was DM. DB would have solved it.");
  expect(sentence([BJ, AT, GK, DB], [BJ, AT, DB])).toBe("Pair 3, GK, was one too many.");
  expect(sentence([BJ, AT, GK], right)).toBe("A pair was missing after pair 2: DB.");
  expect(sentence([AT, DB, GK], right)).toMatch(/^A pair was missing.*: BJ\.$/);
  expect(sentence([BJ, AT, DB], [BJ, PARITY, AT, DB])).toBe("Parity was missing after pair 1: BB.");
  expect(sentence([AT, GK], [AT, GK, TWIST])).toBe("A twist was missing: UFR, UFL.");
  expect(sentence([AT, GK, back(TWIST)], [AT, GK, TWIST])).toBe("The twist, UFR, UFL, went the wrong way.");
  expect(sentence([AT, GK, TWIST], [AT, GK])).toBe("The twist, UFR, UFL, was one too many.");
});

test("an algorithm with one wrong turn", () => {
  const wrong = (change: (turn: QuarterTurn) => QuarterTurn[]) => [AT, [...DB.slice(0, 2), ...change(DB[2]), ...DB.slice(3)], GK];
  const right = [AT, DB, GK];
  expect(sentence(wrong((turn) => [invertMove(turn) as QuarterTurn]), right)).toMatch(/^In pair 2, a turn went wrong: (\w)('?) instead of \1(?!\2\.)'?\.$/);
  expect(sentence(wrong(() => []), right)).toMatch(/^In pair 2, a turn was missing: \w'?\.$/);
  expect(sentence(wrong((turn) => [turn, turn]), right)).toMatch(/^In pair 2, a turn was one too many: \w'?\.$/);
});

test.each([
  ["usual", "Pair 4 was KG. GK would have solved it.", "Parity was missing after pair 1: BB."],
  ["speffz", "Pair 4 was OK. KO would have solved it.", "Parity was missing after pair 1: BB."],
  ["names", "Pair 4 was RDB-FDR. FDR-RDB would have solved it.", "Parity was missing after pair 1: UBR-UR."],
] as const)("the sentences with %s", (scheme, inverse, parity) => {
  const read = readLettering(SCHEMES[scheme] as LetteringScheme);
  if (!read.ok) throw new Error("bad letters");
  const options = { ...OPTIONS, lettering: read.lettering };
  expect(review([BJ, AT, DB, KG], [BJ, AT, DB, GK], "full", options).sentence).toBe(inverse);
  expect(review([BJ, AT, DB], [BJ, PARITY, AT, DB], "full", options).sentence).toBe(parity);
});

test.each<Hold>([{ top: "U", front: "F" }, { top: "D", front: "B" }])("pieces and turns are named as seen with $top on top and $front in front", (hold) => {
  const say = (done: string[], right: string[]) => review(done.map((text) => turnsOf(text, hold)), right.map((text) => turnsOf(text, hold)), "full", { ...OPTIONS, hold }).sentence;
  const [first, second] = ["UFR>UBL>LDB", "UFR>FDR>RDB"].map((name) => set.find((each) => each.case === name)!.text);
  expect(say([first, second], [first, second, "[U': [R' D' R D R' D' R, U]]"])).toBe("A twist was missing: UFR, UFL.");
  expect(say([first, second], [first, second, "M' U M' U M' U2 M U M U M U2"])).toBe("A flip was missing: UF, UB.");
  expect(say([first, "R' D' R U R' D' R U'"], [first, "R' D' R U R' D R U'"])).toBe("In pair 2, a turn went wrong: D' instead of D.");
});

test("without one explanation it says what is left", () => {
  expect(sentence([AT], [AT, DB, GK])).toBe("Left: 5 corners");
  expect(sentence([AT], [AT, FLIP, TWIST])).toMatch(/^Left: 2 twisted corners, UFR and UFL; 2 flipped edges, U. and U.$/);
  expect(sentence([], [AT])).toBeNull();
});
