// The numbers of the statistics page. All solves and attempts are made up.
import { expect, test } from "vitest";
import { averageOf, pairNumbers, solvesView } from "../src/app/statistics/numbers";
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

test("the solves of one kind: best, success, and middle times of the solved ones", () => {
  const solve = (i: number, outcome: SavedSolve["outcome"], memoMs: number, solveMs: number): SavedSolve => ({ ...newSolve(), id: String(i), outcome, memoMs, solveMs });
  const view = solvesView([solve(1, "solved", 30_004, 20_004), solve(2, "given-up", 1000, 1000), solve(3, "solved", 40_000, 30_000), solve(4, "solved", 50_000, 22_000), solve(5, "lost-track", 1000, 1000)]);
  expect(view.rows.map(({ totalMs }) => totalMs)).toEqual([50_000, null, 70_000, 72_000, null]);
  expect(view).toMatchObject({ bestMs: 50_000, averageOf5: "DNF", averageOf12: null, solved: 3, memoMs: 40_000, solveMs: 22_000 });
  expect(view.latest).toEqual([null, 72_000, 70_000, null, 50_000]);
  expect(solvesView([])).toMatchObject({ bestMs: null, averageOf5: null, solved: 0, memoMs: null });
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
