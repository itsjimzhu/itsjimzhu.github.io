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
const said = ({ points }: ReturnType<typeof review>) => points && `${points.title}: ${points.items.join("; ")}`;
/** The one mistake that it names. */
const mistake = (did: QuarterTurn[][], right: QuarterTurn[][], options = OPTIONS) => said(review(did, right, "full", options))?.replace(/^Mistakes: /, "");

test("a right solve: parity, a twist and a flip have names, and edges and corners have their times", () => {
  const steps = [BJ, FLIP, PARITY, AT, TWIST];
  const { parts, points } = review(steps, steps);
  expect(points).toBeNull();
  expect(parts.map(({ name, number }) => [name, number])).toEqual([["BJ", 1], [expect.stringMatching(/^Flip U., U.$/), null], ["Parity BB", null], ["AT", 2], ["Twist UFR, UFL", null]]);
  const time = (all: QuarterTurn[][]) => all.reduce((ms, turns) => ms + (turns.length - 1) * 90 + 700, 0);
  expect(parts.map(({ section }) => section)).toEqual([{ kind: "edge", ms: time([BJ, FLIP, PARITY]) - 700 }, null, null, { kind: "corner", ms: time([AT, TWIST]) }, null]);
  // A late flip starts no second heading.
  const late = [BJ, AT, FLIP, DB];
  expect(review(late, late).parts.map(({ section }) => section)).toEqual([{ kind: "edge", ms: time([BJ]) - 700 }, { kind: "corner", ms: time([AT, FLIP, DB]) }, null, null]);
  expect(review([AT, DB], [AT, DB], "corners").parts.map(({ section }) => section)).toEqual([null, null]);
});

test("after a DNF: one point for each sort of mistake", () => {
  const right = [BJ, AT, DB, GK];
  expect(mistake([BJ, AT, BD, GK], right)).toBe("Pair 3: did BD instead of DB");
  expect(mistake([BJ, AT, DM, GK], right)).toBe("Pair 3: did DM instead of DB");
  expect(mistake([BJ, AT, GK, DB], [BJ, AT, DB])).toBe("Pair 3: GK was extra");
  expect(mistake([BJ, AT, GK], right)).toBe("After pair 2: missed DB");
  expect(mistake([AT, DB, GK], right)).toMatch(/^(.*: m|M)issed BJ$/);
  expect(mistake([BJ, AT, DB], [BJ, PARITY, AT, DB])).toBe("After pair 1: missed parity BB");
  expect(mistake([AT, GK], [AT, GK, TWIST])).toBe("Missed twist UFR, UFL");
  expect(mistake([AT, GK, back(TWIST)], [AT, GK, TWIST])).toBe("Twist: UFR, UFL went the wrong way");
  expect(mistake([AT, GK, TWIST], [AT, GK])).toBe("Twist: UFR, UFL was extra");
});

test("an algorithm with one wrong turn", () => {
  const wrong = (change: (turn: QuarterTurn) => QuarterTurn[]) => [AT, [...DB.slice(0, 2), ...change(DB[2]), ...DB.slice(3)], GK];
  const right = [AT, DB, GK];
  expect(mistake(wrong((turn) => [invertMove(turn) as QuarterTurn]), right)).toMatch(/^Pair 2: turned (\w)('?) instead of \1(?!\2$)'?$/);
  expect(mistake(wrong(() => []), right)).toMatch(/^Pair 2: missed turn \w'?$/);
  expect(mistake(wrong((turn) => [turn, turn]), right)).toMatch(/^Pair 2: extra turn \w'?$/);
});

test.each([
  ["usual", "Pair 4: did KG instead of GK", "After pair 1: missed parity BB"],
  ["speffz", "Pair 4: did OK instead of KO", "After pair 1: missed parity BB"],
  ["names", "Pair 4: did RDB-FDR instead of FDR-RDB", "After pair 1: missed parity UBR-UR"],
] as const)("the points with %s", (scheme, inverse, parity) => {
  const read = readLettering(SCHEMES[scheme] as LetteringScheme);
  if (!read.ok) throw new Error("bad letters");
  const options = { ...OPTIONS, lettering: read.lettering };
  expect(mistake([BJ, AT, DB, KG], [BJ, AT, DB, GK], options)).toBe(inverse);
  expect(mistake([BJ, AT, DB], [BJ, PARITY, AT, DB], options)).toBe(parity);
});

test.each<Hold>([{ top: "U", front: "F" }, { top: "D", front: "B" }])("pieces and turns are named as seen with $top on top and $front in front", (hold) => {
  const say = (done: string[], right: string[]) => mistake(done.map((text) => turnsOf(text, hold)), right.map((text) => turnsOf(text, hold)), { ...OPTIONS, hold });
  const [first, second] = ["UFR>UBL>LDB", "UFR>FDR>RDB"].map((name) => set.find((each) => each.case === name)!.text);
  expect(say([first, second], [first, second, "[U': [R' D' R D R' D' R, U]]"])).toBe("Missed twist UFR, UFL");
  expect(say([first, second], [first, second, "M' U M' U M' U2 M U M U M U2"])).toBe("Missed flip UF, UB");
  expect(say([first, "R' D' R U R' D' R U'"], [first, "R' D' R U R' D R U'"])).toBe("Pair 2: turned D' instead of D");
});

test("without one explanation it says what is left", () => {
  expect(mistake([AT], [AT, DB, GK])).toBe("Left on the cube: 5 corners");
  expect(mistake([AT], [AT, FLIP, TWIST])).toMatch(/^Left on the cube: 2 twisted corners: UFR, UFL; 2 flipped edges: U., U.$/);
  expect(review([], [AT]).points).toBeNull();
});
