// @vitest-environment jsdom
// Today and the sorting round, with the real controller, trainer, schedule and database. The cube and the time are made up.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { dayAround } from "../src/app/day";
import { PracticeScreens } from "../src/ui/practice/PracticeScreens";
import { ALGS, practiceKit, type Kit } from "./practice-kit";
import { turnsOf } from "./training-helpers";

afterEach(cleanup);
const DAY = 86_400_000;
const SIX = [...ALGS.keys()].filter((name) => name.startsWith("UFR>")).slice(0, 6);
const GREEN = { top: "U", front: "F" } as const;

async function dontKnow(kit: Kit) {
  await kit.pass(600);
  const name = kit.asked;
  kit.practice.actions.skip(kit.drill.prompt!.number);
  await kit.pass(100);
  return name;
}
/** Right until the round ends by itself. Gives what was asked. */
async function toTheEnd(kit: Kit) {
  const asked: string[] = [];
  while (kit.view.stage === "drill" && asked.length < 20) {
    asked.push(await kit.right());
    await kit.pass(600);
  }
  await kit.saved();
  return asked;
}

test("sorting asks each pair once, Don't know makes it new, and Today teaches it and does not repeat it", async () => {
  const kit = await practiceKit({ cases: SIX, which: "today" });
  const { actions } = kit.practice;
  expect(kit.view.setup).toMatchObject({ today: { review: 0, fresh: 6 }, sorting: { left: 6, now: 6 }, learned: 0 });
  actions.startSorting();
  await kit.pass(20);
  expect(kit.drill).toMatchObject({ round: "sort", left: 6 });
  const unknown = [await dontKnow(kit), await dontKnow(kit)];
  const known = await toTheEnd(kit);
  expect([...unknown, ...known].sort()).toEqual([...SIX].sort());
  expect(kit.view).toMatchObject({ stage: "end", end: { round: "sort", stopped: false, asked: 6, known: 4, after: { unsorted: 0 } } });
  expect(kit.view.end.again.map((each) => each.case).sort()).toEqual([...unknown].sort());

  actions.toSetup();
  await kit.saved();
  expect(kit.view.setup).toMatchObject({ today: { review: 0, fresh: 2 }, sorting: { left: 0 }, learned: 4 });
  actions.start();
  await kit.pass(20);
  expect((await toTheEnd(kit)).sort()).toEqual([...unknown].sort());
  expect(kit.view).toMatchObject({ stage: "end", end: { round: "today", stopped: false, asked: 2, known: 2, after: { next: null } } });
  const { sessions, attempts } = await kit.saved();
  expect(attempts).toHaveLength(8);
  expect(sessions.map(({ endedAt }) => endedAt)).not.toContain(null);

  actions.toSetup();
  await kit.saved();
  expect(kit.view.setup).toMatchObject({ today: { review: 0, fresh: 0, next: { count: expect.any(Number) } }, chosen: [] });

  // All of them are back within three months.
  kit.clock.stall(100 * DAY);
  const later = (await kit.openPage()).getState().setup;
  expect(later).toMatchObject({ today: { review: 6, fresh: 0 }, due: { corner: 6, edge: 0 } });
});

test("he can stop sorting and go on later, and a don't know can be taken back", async () => {
  const kit = await practiceKit({ cases: SIX, which: "today" });
  const { actions } = kit.practice;
  actions.startSorting();
  const name = await dontKnow(kit);
  await kit.pass(600);
  actions.retry(kit.drill.prompt!.number, "retry-last");
  expect(kit.asked).toBe(name);
  await kit.right();
  await kit.right();
  await kit.pass(600);
  actions.finish();
  await kit.pass(2000);
  await kit.saved();
  expect(kit.view.end).toMatchObject({ stopped: true, asked: 2, known: 2, again: [], after: { unsorted: 4 } });
  actions.startSorting();
  await kit.pass(20);
  expect(kit.drill.left).toBe(4);
});

test("after a change of orientation only the pairs that are left are asked", async () => {
  const kit = await practiceKit({ cases: SIX, which: "today" });
  kit.practice.actions.start();
  const done = await kit.right();
  for (let i = 0; i < 6 && !kit.drill.otherHold; i++) {
    await kit.pass(600);
    kit.turn(turnsOf(ALGS.get(kit.asked)!, GREEN));
    await kit.pass(1700);
    if (kit.drill.phase === "execution" && !kit.drill.otherHold) kit.practice.actions.skip(kit.drill.prompt!.number);
  }
  expect(kit.drill.otherHold).toEqual(GREEN);
  kit.practice.actions.useOtherHold();
  await kit.pass(600);
  expect(kit.drill).toMatchObject({ round: "today", left: 5, hold: GREEN });
  expect(kit.asked).not.toBe(done);
});

test("the screens say what is due, that it ends, and what comes tomorrow", async () => {
  const kit = await practiceKit({ cases: SIX.slice(0, 2), which: "today" });
  render(<PracticeScreens practice={kit.practice} lab={kit.lab} leave={() => {}} asking={false} stay={() => {}} leaveAnyway={() => {}} />);
  const during = (run: () => Promise<unknown>) => act(async () => void (await run()));
  const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const words = () => document.body.textContent!;
  expect(words()).toContain("Nothing to review, 2 new. About 2 minutes.");
  expect(words()).toContain("Know many of these already? Find out: each pair once. Not asked yet: 2.");

  tap("Find out: 2 pairs");
  await during(() => kit.pass(600));
  expect(words()).toContain("2 left");
  const letters = kit.drill.prompt!.letters;
  tap("Don't know");
  expect(words()).toContain(`${letters} not known`);
  expect(screen.getByRole("button", { name: `Retry ${letters}` })).toBeTruthy();
  await during(() => toTheEnd(kit));
  expect(words()).toContain("Sorting round done");
  expect(words()).toContain("You knew 1 of 2.");
  tap("Go to Today");
  await during(() => kit.saved());
  tap("Start: 1 pair");
  await during(() => kit.pass(600));
  expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  await during(() => toTheEnd(kit));
  expect(words()).toContain("Done for today");
  expect(words()).toContain("1 of 1 right at the first try.");
  expect(words()).toMatch(/Tomorrow: \d to review\./);
  tap("Choose pairs");
  await during(() => kit.saved());
  expect(words()).toMatch(/Nothing to review\.Next: \d/);
  tap("Practise the weakest");
  await during(() => kit.pass(600));
  expect(kit.drill).toMatchObject({ round: "free", left: null });
});

test("his day goes from 4 in the morning to 4 in the morning", () => {
  const { startMs, endMs } = dayAround(new Date(2026, 0, 31, 3, 59));
  expect([new Date(startMs), new Date(endMs)]).toEqual([new Date(2026, 0, 30, 4), new Date(2026, 0, 31, 4)]);
  expect(dayAround(new Date(2026, 0, 31, 4)).startMs).toBe(endMs);
});
