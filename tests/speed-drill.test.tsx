// @vitest-environment jsdom
// The speed drill, with the real controller, trainer, schedule and database. The cube and the time are made up.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { parseAlg } from "../src/algs/notation";
import { pauseOf, speedOf } from "../src/app/practice/speed";
import { listAlgorithms } from "../src/storage/algorithms";
import { inverseCase } from "../src/training/cases";
import { isSpeedDrill } from "../src/training/results";
import { scheduleOf } from "../src/training/schedule";
import type { AttemptRecord } from "../src/training/session";
import { PracticeScreens } from "../src/ui/practice/PracticeScreens";
import { cube } from "./lab-kit";
import { ALGS, drilling, practiceKit, WHITE_ORANGE, type Kit } from "./practice-kit";
import { newAttempt } from "./storage-helpers";
import { turnsOf } from "./training-helpers";

afterEach(cleanup);
const CASES = [...ALGS.keys()].filter((name) => name.startsWith("UFR>")).slice(0, 3);
const written = (text: string) => {
  const parsed = parseAlg(text);
  if (!parsed.ok) throw new Error(text);
  return parsed.alg;
};
/** One try with this algorithm, with a pause of 420 ms before one of the cube's turns. */
function tried(text: string, pauseBefore: number, gap = 80) {
  const moves = turnsOf(text, WHITE_ORANGE);
  let at = 0;
  return { moves, moveMs: moves.map((_, i) => (i === 0 ? 0 : (at += i === pauseBefore ? 420 : gap))) };
}
const record = (changes: Partial<AttemptRecord>): AttemptRecord => ({ ...(newAttempt("made-up") as AttemptRecord), hinted: true, ...changes });

describe("the longest pause", () => {
  const pause = (text: string, pauseBefore: number, gap?: number) => pauseOf(tried(text, pauseBefore, gap), written(text), WHITE_ORANGE);

  test("is placed in the algorithm as it is written out", () => {
    expect(pause("[R U R', D]", 3)).toEqual({ before: "R U R'", after: "D R U' R' D'", ms: 420, isTurns: false });
    // M' is two of the cube's turns, and moves the centres.
    expect(pause("[M', U2]", 4)).toEqual({ before: "M' U2", after: "M U2", ms: 420, isTurns: false });
    // R R' cancels, so he does not do it.
    const shown = written("[U R: [R' D R, U2]]");
    expect(pauseOf(tried("U D R U2 R' D' R U2 R' U'", 3), shown, WHITE_ORANGE)).toEqual({ before: "U D R", after: "U2 R' D' R U2 R' U'", ms: 420, isTurns: false });
  });

  test("is none if there is only the time between the halves of a slice", () => {
    expect(pause("[R U R', D]", -1, 60)).toBeNull();
  });

  test("of other turns than the algorithm's is shown in the turns that the cube reported", () => {
    expect(pauseOf(tried("R U2 R'", 3), written("[R U R', D]"), WHITE_ORANGE)).toEqual({ before: "R U2", after: "R'", ms: 420, isTurns: true });
  });
});

test("the best, the WCA average of the last five, and the usual place of the pause", () => {
  const text = "[R U R', D]";
  const tries = [3000, 2000, 1000, 4000, 1500, 2500].map((executionMs, i) => record({ executionMs, ...tried(text, i < 2 ? 1 : 3) }));
  const wrong = record({ outcome: "incorrect", executionMs: 500 });
  const falseStart = record({ recovered: true, recoveredFrom: 2, executionMs: 100 });
  const invalid = record({ outcome: "invalid", invalidReason: "stopped", executionMs: null });
  const view = speedOf("AB", [...tries.slice(0, 3), wrong, falseStart, ...tries.slice(3), invalid], written(text), WHITE_ORANGE);
  expect(view).toMatchObject({ lastMs: 2500, bestMs: 1000, lastFiveMs: 2000, averageMs: 2250, usualPause: { before: "R U R'", count: 4, of: 6, ms: 420 } });
  expect(view.tries.map(({ ms }) => ms)).toEqual([3000, 2000, 1000, null, null, 4000, 1500, 2500]);
  expect(view.tries.map(({ right }) => right)).toEqual([true, true, true, false, true, true, true, true]);
  expect(speedOf("AB", tries.slice(0, 4), null, WHITE_ORANGE).lastFiveMs).toBeNull();
  expect(speedOf("AB", tries.slice(0, 2), null, WHITE_ORANGE).averageMs).toBeNull();
});

const scheduleNow = async (kit: Kit) => {
  const { sessions, attempts } = await kit.saved();
  return scheduleOf(cube, sessions, attempts, { algorithms: await listAlgorithms(kit.db), nowMs: Date.parse("2026-03-01T00:00:00.000Z") });
};

test("a drill goes on until he stops, is saved as shown, and leaves the schedule as it was", async () => {
  // One pair is learned first, so that a miss would show.
  const kit = await drilling({ cases: CASES });
  const name = await kit.right();
  kit.practice.actions.finish();
  await kit.pass(2000);
  const before = await scheduleNow(kit);
  expect(before.cards.get(name)).toMatchObject({ learned: true });
  // The next day, so that the first try would be a review.
  kit.clock.stall(24 * 3_600_000);
  kit.device.report();
  await kit.pass(100);

  const practice = await kit.openPage(name, true);
  const drill = () => practice.getState().drill;
  await kit.pass(20);
  expect(practice.getState().stage).toBe("drill");
  expect(drill()).toMatchObject({ round: "speed", prompt: { shown: true }, speed: { tries: [], lastMs: null } });
  render(<PracticeScreens practice={practice} lab={kit.lab} asking={false} stay={() => {}} leaveAnyway={() => {}} />);
  const once = async (which: string) => {
    await kit.pass(600);
    kit.turn(kit.turnsFor(which));
    await kit.pass(1700);
  };
  await once(name);
  await once(inverseCase(name));
  for (let i = 0; i < 5; i++) await once(name);
  expect(drill()).toMatchObject({ right: 6, done: 7, speed: { tries: { length: 7 } } });
  const { lastMs, bestMs, lastFiveMs } = drill().speed!;
  // The turns are 60 ms apart.
  const time = (kit.turnsFor(name).length - 1) * 60;
  expect([lastMs, bestMs, lastFiveMs]).toEqual([time, time, time]);
  await screen.findByText("Average of 5");

  fireEvent.keyDown(document.body, { key: " " });
  fireEvent.keyUp(document.body, { key: " " });
  await kit.pass(2000);
  expect(practice.getState()).toMatchObject({ stage: "end", end: { right: 6, done: 7, settling: false } });
  await screen.findByText("✕ wrong");
  expect(document.querySelectorAll(".practice-times li")).toHaveLength(7);
  const shown = (time / 1000).toFixed(2);
  expect(document.querySelector(".lab-times")!.textContent).toBe(`BestAverageTurning${shown}${shown}`);
  expect(document.querySelector(".practice-points")!.textContent).toBe("Not counted for review");

  const { sessions, attempts } = await kit.saved();
  const drills = sessions.filter(isSpeedDrill);
  expect(drills).toHaveLength(1);
  const saved = attempts.filter(({ sessionId }) => sessionId === drills[0].id);
  expect(saved).toHaveLength(7);
  expect(saved.every(({ hinted }) => hinted)).toBe(true);
  expect((await scheduleNow(kit)).cards).toEqual(before.cards);
  practice.actions.toSetup();
  await kit.saved();
  expect(practice.getState().setup).toMatchObject({ only: null, speed: false, missed: 0 });
});

test("without a cube it waits for Start, which connects one", async () => {
  const kit = await practiceKit({ cases: CASES, connect: false });
  const practice = await kit.openPage(CASES[1], true);
  expect(practice.getState()).toMatchObject({ stage: "setup", setup: { speed: true, only: { case: CASES[1] } } });
  practice.actions.start();
  await kit.connected();
  expect(practice.getState()).toMatchObject({ stage: "drill", drill: { round: "speed" } });
});
