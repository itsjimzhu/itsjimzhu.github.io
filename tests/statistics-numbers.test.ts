// The numbers of the statistics page. All solves and attempts are made up.
import { expect, test } from "vitest";
import { averageOf, pairNumbers, solvesView, timesOf } from "../src/app/statistics/numbers";
import type { Attempt, SavedSolve, Session } from "../src/storage/types";
import { AB, BA, newAttempt, newSession, newSolve } from "./storage-helpers";

const NOW = Date.parse("2026-03-31T12:00:00.000Z");
const DAY = 86_400_000;

test("averages leave out the best and the worst, and a DNF is the worst", () => {
  expect(averageOf([10, 20, 30, 40], 5)).toBeNull();
  // Newest first, so the last one here is too old.
  expect(averageOf([50, 10, 20, 30, 40, 999], 5)).toBe(30);
  expect(averageOf([50, null, 20, 30, 40], 5)).toBe(40);
  expect(averageOf([null, null, 20, 30, 40], 5)).toBe("DNF");
  expect(averageOf([null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 12)).toBe(6.5);
});

test("best and rolling: the single, the average of 5 and of 12", () => {
  const all = (...times: (number | null)[]) => timesOf(times).map(({ best, rolling }) => [best, rolling]);
  const none = [null, null];
  expect(all()).toEqual([none, none, none]);
  // Too few for an average.
  expect(all(40, 10, null, 30)).toEqual([[10, 40], none, none]);
  expect(all(null, null)).toEqual([["DNF", "DNF"], none, none]);
  // Newest first. By hand: 60 40 20 70 50 is 50, then 40 20 70 50 30 is 40, then 20 70 50 30 10 is 33.3.
  expect(all(60, 40, 20, 70, 50, 30, 10)).toEqual([[10, 60], [100 / 3, 50], none]);
  // One DNF is the worst: DNF 40 20 70 50 is 53.3, and 40 20 70 50 30 is 40.
  expect(all(null, 40, 20, 70, 50, 30)).toEqual([[20, "DNF"], [40, 160 / 3], none]);
  // Two in the last 5: DNF. The best is 30 20 40 60 50, 40.
  expect(all(null, null, 30, 20, 40, 60, 50)).toEqual([[20, "DNF"], [40, "DNF"], none]);
  expect(all(null, null, 1, 2, 3)).toEqual([[1, "DNF"], ["DNF", "DNF"], none]);
  // The last 12 are 1 to 11 with a DNF, so 2 to 11. Before that 1 to 11 with a 0, so 1 to 10.
  expect(all(null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0)[2]).toEqual([5.5, 6.5]);
});

test("the solves of one kind, where the memo and the solve of a DNF are DNFs too", () => {
  const solve = (i: number, outcome: SavedSolve["outcome"], memoMs: number, solveMs: number): SavedSolve => ({ ...newSolve(), id: String(i), outcome, memoMs, solveMs });
  const solves = [solve(6, "solved", 30_004, 20_004), solve(5, "given-up", 1000, 1000), solve(4, "solved", 40_000, 30_000), solve(3, "solved", 50_000, 22_000), solve(2, "solved", 45_000, 25_000), solve(1, "lost-track", 1000, 1000)];
  const view = solvesView(solves);
  expect(view.rows.map(({ totalMs, memoMs, averageOf5, averageOf12 }) => [totalMs, memoMs, averageOf5, averageOf12])).toEqual([
    [50_000, 30_000, (70_000 + 72_000 + 70_000) / 3, null], [null, 1000, "DNF", null], [70_000, 40_000, null, null], [72_000, 50_000, null, null], [70_000, 45_000, null, null], [null, 1000, null, null],
  ]);
  expect(view.total.slice(0, 2)).toEqual([{ best: 50_000, rolling: 50_000 }, { best: 212_000 / 3, rolling: 212_000 / 3 }]);
  expect(view.memo.slice(0, 2)).toEqual([{ best: 30_000, rolling: 30_000 }, { best: 45_000, rolling: 45_000 }]);
  expect(view.solve.slice(0, 2)).toEqual([{ best: 20_000, rolling: 20_000 }, { best: 77_000 / 3, rolling: 77_000 / 3 }]);
  expect(view.solved).toBe(4);
  expect(view.latest).toEqual([null, 70_000, 72_000, 70_000, null, 50_000]);
});

const usual = newSession();
const session = (id: string, changes: Partial<Session> = {}): Session => ({ ...usual, id, endedAt: null, cube: "bluetooth", ...changes });
const SESSIONS = [session("round"), session("drill", { caseCount: 1, trainer: { ...usual.trainer, avoidRecent: 0 } }), session("simulated", { cube: "simulated" })];
let count = 0;
const attempt = (daysAgo: number, changes: Partial<Attempt> = {}): Attempt => ({ ...newAttempt("round"), id: String(count++), promptedAt: new Date(NOW - daysAgo * DAY).toISOString(), ...changes });
const WRONG = { outcome: "incorrect", done: BA } as const;

test("the last 7 days and the 7 before: known pairs, first tries and middle times", () => {
  const { weeks } = pairNumbers(SESSIONS, [
    attempt(20, { case: BA }),
    attempt(10, WRONG),
    // The same day again, so not a first try. But now the pair is known.
    attempt(9.99, { recallMs: 2000, executionMs: 1000 }),
    attempt(3, { recallMs: 1000, executionMs: 500 }),
    attempt(2, { case: BA, recallMs: 1200, executionMs: 700 }),
    attempt(1, { case: "UFR>UBL>UFL", ...WRONG }),
    attempt(1, { case: "UF>UB>UR" }),
  ], "UFR", NOW);
  expect(weeks).toEqual([
    { known: 2, firsts: 3, right: 2, recallMs: 1100, turningMs: 600 },
    { known: 2, firsts: 1, right: 0, recallMs: 2000, turningMs: 1000 },
  ]);
});

test("a speed drill counts only for turning times, and the simulated cube for nothing", () => {
  const drill = { sessionId: "drill", hinted: true, recallMs: 1, executionMs: 400 } as const;
  const { weeks, pairs } = pairNumbers(SESSIONS, [
    attempt(3, { recallMs: 1000, executionMs: 800 }),
    attempt(2, WRONG),
    attempt(1, drill),
    attempt(1, { ...drill, ...WRONG }),
    attempt(1, { ...drill, case: BA }),
    attempt(1, { sessionId: "simulated", executionMs: 1 }),
  ], "UFR", NOW);
  expect(weeks[0]).toEqual({ known: 1, firsts: 2, right: 1, recallMs: 1000, turningMs: 400 });
  expect(pairs).toEqual([
    { case: AB, tries: 2, right: 1, recallMs: 1000, turningMs: 600, timeMs: 1600 },
    { case: BA, tries: 0, right: 0, recallMs: null, turningMs: 400, timeMs: null },
  ]);
});

test("a pair shows its last 10 tries", () => {
  const tries = Array.from({ length: 14 }, (_, i) => attempt(14 - i, i < 6 ? WRONG : { recallMs: 1000 + i, executionMs: 500 }));
  expect(pairNumbers(SESSIONS, tries, "UFR", NOW).pairs).toMatchObject([{ tries: 10, right: 8, recallMs: 1009.5 }]);
});
