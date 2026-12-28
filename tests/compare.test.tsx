// @vitest-environment jsdom
// Comparing two algorithms of a pair, with the real controller, trainer, schedule and database. All made up.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { LibraryController, PairRow } from "../src/app/libraryTypes";
import { comparedOf, compareOf } from "../src/app/practice/speed";
import type { QuarterTurn } from "../src/cube/moves";
import { addAlgorithm, listAlgorithms } from "../src/storage/algorithms";
import { inverseCase } from "../src/training/cases";
import { isSpeedDrill } from "../src/training/results";
import { scheduleOf } from "../src/training/schedule";
import type { AttemptRecord } from "../src/training/session";
import { LeavingProvider } from "../src/ui/library/leaving";
import { PairScreen } from "../src/ui/library/PairScreen";
import { PracticeScreens } from "../src/ui/practice/PracticeScreens";
import { cube } from "./lab-kit";
import { ALGS, drilling, WHITE_ORANGE } from "./practice-kit";
import { newAttempt } from "./storage-helpers";
import { turnsOf, undo } from "./training-helpers";

afterEach(cleanup);
const CASES = [...ALGS.keys()].filter((name) => name.startsWith("UFR>")).slice(0, 3);
/** Another algorithm for the same pair: the one for its inverse, backwards. */
const otherFor = (name: string) => undo(turnsOf(ALGS.get(inverseCase(name))!)).join(" ");

describe("which is faster", () => {
  const [name] = CASES;
  const texts = [ALGS.get(name)!, otherFor(name)];
  const shown = (i: number) => comparedOf(`id-${i}`, { text: texts[i], isTurns: false }, WHITE_ORANGE);
  const two = [shown(0), shown(1)] as const;
  const tried = (i: number, executionMs: number, changes: Partial<AttemptRecord> = {}): AttemptRecord => {
    const moves = turnsOf(texts[i], WHITE_ORANGE);
    return { ...(newAttempt("made-up") as AttemptRecord), hinted: true, moves, moveMs: moves.map((_, at) => at * 80), executionMs, ...changes };
  };
  const compare = (a: number[], b: number[], more: AttemptRecord[] = []) => compareOf([...a.map((ms) => tried(0, ms)), ...b.map((ms) => tried(1, ms)), ...more], two, WHITE_ORANGE);
  const A = [1400, 1500, 1500, 1600, 3000];
  const B = [1000, 1200, 1250, 1300, 1400];

  test("a try counts for the one whose turns were done, and only with a time", () => {
    const others = [tried(0, 100, { moves: ["R"] as QuarterTurn[] }), tried(0, 100, { recovered: true, recoveredFrom: 1 }), tried(1, 100, { outcome: "incorrect" })];
    const { sides, now } = compare([1500, 1400, 1700], [1000, 1200], others);
    expect(sides).toMatchObject([{ tries: 3, bestMs: 1400, averageMs: 1500 }, { tries: 2, bestMs: 1000, averageMs: null }]);
    expect(now).toBe(1);
    expect(compare([1500], [1500]).now).toBe(0);
  });

  test("needs five tries of each, and more than the spread of the times", () => {
    const steady = [1500, 1510, 1520, 1530, 1540];
    expect(compare(steady, B).faster).toEqual({ side: 1, byMs: 270 });
    expect(compare(steady, B.slice(1)).faster).toBeNull();
    // 283 ms apart, but one of A was very slow.
    expect(compare(A, B).faster).toBeNull();
    expect(compare(steady, steady).faster).toBeNull();
  });
});

test("the two take turns, the faster one can be made the main one, and the schedule stays as it was", async () => {
  // One pair is learned first, so that a miss would show.
  const kit = await drilling({ cases: CASES });
  const name = await kit.right();
  kit.practice.actions.finish();
  await kit.pass(2000);
  // Another round would add the inverse.
  kit.practice.actions.setOptions({ besideInverse: true });
  expect((await addAlgorithm(kit.db, cube, { source: "typed", case: name, text: otherFor(name) })).ok).toBe(true);
  const algorithms = await listAlgorithms(kit.db, name);
  const a = algorithms.find(({ isMain }) => isMain)!;
  const b = algorithms.find(({ isMain }) => !isMain)!;
  const cardsNow = async () => {
    const { sessions, attempts } = await kit.saved();
    return scheduleOf(cube, sessions, attempts, { algorithms: await listAlgorithms(kit.db), nowMs: Date.parse("2026-03-01T00:00:00.000Z") }).cards;
  };
  const before = await cardsNow();
  expect(before.get(name)).toMatchObject({ learned: true });
  kit.clock.stall(24 * 3_600_000);
  kit.device.report();
  await kit.pass(100);

  const practice = await kit.openPage(name, true, [a.id, b.id]);
  await kit.pass(20);
  render(<PracticeScreens practice={practice} lab={kit.lab} asking={false} stay={() => {}} leaveAnyway={() => {}} />);
  const compared = () => practice.getState().drill.speed!.compare!;
  const once = async (which: typeof a) => {
    await kit.pass(600);
    kit.turn(turnsOf(which.text!, WHITE_ORANGE), which === a ? 100 : 50);
    await kit.pass(300);
  };
  expect(practice.getState().drill).toMatchObject({ round: "speed", prompt: { algorithm: a.text } });
  // He does B though A is asked, so A is asked again.
  await once(b);
  expect(compared()).toMatchObject({ now: 0, sides: [{ tries: 0 }, { tries: 1 }] });
  await screen.findByText(/ for B$/);
  await once(a);
  for (let i = 0; i < 4; i++) {
    expect(practice.getState().drill.prompt!.algorithm).toBe(a.text);
    await once(a);
    expect(practice.getState().drill.prompt!.algorithm).toBe(b.text);
    expect(compared().faster).toBeNull();
    await once(b);
  }
  expect(compared()).toMatchObject({ sides: [{ tries: 5 }, { tries: 5 }], faster: { side: 1 } });

  practice.actions.finish();
  await kit.pass(2000);
  await kit.saved();
  expect(practice.getState()).toMatchObject({ stage: "end", mainId: a.id, end: { settling: false } });
  const { sessions, attempts } = await kit.saved();
  const drills = sessions.filter(isSpeedDrill);
  expect(drills).toHaveLength(1);
  expect(attempts.filter(({ sessionId }) => sessionId === drills[0].id)).toHaveLength(10);
  expect(await cardsNow()).toEqual(before);

  await screen.findByText(/^B is \d\.\d\d s faster$/);
  expect([...document.querySelectorAll(".lab-times th")].map((cell) => cell.textContent)).toEqual(["Algorithm", "Tries", "Best", "Average", "Pause", "A", "B"]);
  screen.getByText("! Restarts the pair's review");
  fireEvent.click(await screen.findByRole("button", { name: "Make B the main one" }));
  await kit.saved();
  expect((await listAlgorithms(kit.db, name)).filter(({ isMain }) => isMain).map(({ id }) => id)).toEqual([b.id]);
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Make B the main one" })).toBeNull());
  expect(practice.getState().mainId).toBe(b.id);
  expect(await cardsNow()).toEqual(before);
});

test("a pair's page offers it for two algorithms, and lets him pick two of three", async () => {
  const algorithm = (id: string) => ({ id, case: CASES[0], text: id, source: "typed", isMain: id === "one", createdAt: "" });
  const library = { actions: { builtInFor: () => null, endsTurned: () => false, nextReview: async () => null, dismissMessage() {} } } as unknown as LibraryController;
  const speedDrill = vi.fn();
  const show = (...ids: string[]) => {
    cleanup();
    const algorithms = ids.map(algorithm);
    const row = { case: CASES[0], letters: "AB", first: "UBL", second: "FDR", algorithms, main: algorithms[0] } as unknown as PairRow;
    render(
      <LeavingProvider leaveAnyway={() => {}} beforeLeave={() => () => {}} active>
        <PairScreen library={library} row={row} buffer="UFR" bar={null} onBack={() => {}} addOnCube={() => {}} speedDrill={speedDrill} />
      </LeavingProvider>,
    );
  };
  const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  show("one");
  expect(screen.queryByRole("button", { name: "Compare" })).toBeNull();
  show("one", "two");
  tap("Compare");
  expect(speedDrill).toHaveBeenLastCalledWith(CASES[0], ["one", "two"]);
  show("one", "two", "three");
  tap("Compare");
  tap("two");
  expect(screen.getByRole("button", { name: "Compare these two" })).toHaveProperty("disabled", true);
  tap("three");
  tap("Compare these two");
  expect(speedDrill).toHaveBeenLastCalledWith(CASES[0], ["two", "three"]);
});
