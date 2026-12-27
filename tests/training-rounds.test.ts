// Rounds that end: `once` of a session. Everything here is made up.
import { describe, expect, test } from "vitest";
import { loadCube } from "../src/cube/state";
import { checkAttempt } from "../src/storage/check";
import type { Attempt } from "../src/storage/types";
import { inverseCase } from "../src/training/cases";
import { chooseFrom, forget, newChooser, noteResult, seededRandom, type ChooseSettings } from "../src/training/choose";
import { DAY, scheduleOf } from "../src/training/schedule";
import type { Once } from "../src/training/session";
import { random, scramble } from "./algs-helpers";
import { newAttempt, newSession } from "./storage-helpers";
import { madeUpAlgs, Rig, turnsOf, undo, type RigOptions } from "./training-helpers";

const cube = await loadCube();
const algs = madeUpAlgs(cube, "UFR");
const names = [...algs.keys()];
const turns = (name: string) => turnsOf(algs.get(name)!);
/** No two of these are inverses. */
const FIVE = names.filter((name) => name < inverseCase(name)).slice(0, 5);

const started = (once: Once | null, options: Partial<RigOptions> = {}) =>
  Rig.started(cube, { cases: FIVE, once, start: scramble(cube, random(1)), ...options });
const shown = (rig: Rig) => rig.view.prompt!.name;
const doIt = (rig: Rig) => (rig.turn(turns(shown(rig))), rig.wait(100));
const fail = (rig: Rig) => (rig.turn(undo(turns(shown(rig)))), rig.wait(600));
const asked = (rig: Rig) => rig.settled.map(({ record }) => record.case);

describe('once: "right"', () => {
  test("ends by itself once each was right", () => {
    const rig = started("right");
    for (let left = 5; left > 0; left--) {
      expect(rig.view.left).toBe(left);
      doIt(rig);
    }
    expect(rig.view).toMatchObject({ phase: "stopped", prompt: null, left: 0, unconfirmed: 0 });
    expect(asked(rig).sort()).toEqual([...FIVE].sort());
  });

  test("a miss, a shown algorithm and a skip come back, and the skip says nothing", () => {
    for (const miss of [fail, (rig: Rig) => (rig.act("show-algorithm"), doIt(rig)), (rig: Rig) => (rig.act("skip"), rig.wait(100))]) {
      const rig = started("right");
      const missed = shown(rig);
      miss(rig);
      expect(rig.view.left).toBe(5);
      while (rig.view.phase !== "stopped") doIt(rig);
      expect(asked(rig).filter((name) => name === missed)).toHaveLength(2);
      expect(asked(rig)).toHaveLength(6);
      // Not again at once, but after all the others, which are fewer than `missedAfter` asks for.
      expect(asked(rig).at(-1)).toBe(missed);
      if (rig.settled[0].record.outcome === "skipped") expect(rig.settled[0].record).toMatchObject({ hinted: false, done: null });
    }
  });

  test("one that is taken back returns, also if it was the last", () => {
    for (const at of [0, 4]) {
      const rig = started("right");
      for (let i = 0; i < at; i++) doIt(rig);
      const name = shown(rig);
      rig.answerMs = null;
      rig.turn(turns(name));
      expect(rig.view.left).toBe(4 - at);
      expect(rig.view.waitingFor).toBe(at === 4 ? "confirming" : null);
      // The cube says that it is somewhere else.
      rig.truth = scramble(cube, random(9));
      rig.snapshot();
      rig.answerMs = 40;
      rig.snapshot();
      expect(rig.settled[at].record).toMatchObject({ case: name, outcome: "invalid" });
      expect(rig.view).toMatchObject({ phase: "recall", left: 5 - at });
      while (rig.view.phase !== "stopped") doIt(rig);
      expect(asked(rig).filter((each) => each === name)).toHaveLength(2);
    }
  });

  test("after the last pair it waits for the cube, however long, and asks again if it is turned", () => {
    const rig = started("right", { cases: [FIVE[0]], answerMs: null });
    doIt(rig);
    rig.wait(60_000);
    expect(rig.view).toMatchObject({ phase: "waiting", waitingFor: "confirming", prompt: null, left: 0, unconfirmed: 1 });
    const { requests } = rig;
    rig.answerMs = 40;
    rig.turn(["U"]);
    rig.wait(300);
    expect(rig.requests).toBe(requests + 1);
    expect(rig.view.phase).toBe("stopped");
    expect(rig.settled.map(({ record }) => record.outcome)).toEqual(["correct"]);
  });

  test("while it waits, a lost connection brings the pair back, and stop and pause work", () => {
    const waiting = () => {
      const rig = started("right", { cases: [FIVE[0]], answerMs: null });
      doIt(rig);
      return rig;
    };
    const lost = waiting();
    lost.connect("disconnected");
    lost.connect();
    lost.snapshot();
    expect(lost.view).toMatchObject({ phase: "recall", left: 1 });

    const stopped = waiting();
    stopped.act("stop");
    stopped.wait(5000);
    expect(stopped.view.phase).toBe("stopped");
    expect(stopped.settled.map(({ record }) => record.outcome)).toEqual(["invalid"]);

    const paused = waiting();
    paused.act("pause");
    paused.snapshot();
    expect(paused.view.phase).toBe("paused");
    paused.act("resume");
    expect(paused.view.phase).toBe("stopped");
  });

  test("two rounds with the same seed are the same, and another seed is another order", () => {
    const order = (seed: number) => {
      const rig = started("right", { cases: names.slice(0, 40), seed });
      while (rig.view.phase !== "stopped") doIt(rig);
      return asked(rig);
    };
    expect(order(3)).toEqual(order(3));
    expect(order(3)).not.toEqual(order(4));
  });
});

describe('once: "asked"', () => {
  test("no pair is asked twice, whatever came of it", () => {
    const rig = started("asked");
    fail(rig);
    rig.act("show-algorithm");
    doIt(rig);
    rig.act("skip");
    rig.wait(100);
    doIt(rig);
    fail(rig);
    expect(rig.view).toMatchObject({ phase: "stopped", left: 0 });
    expect(asked(rig).sort()).toEqual([...FIVE].sort());
  });

  test("Skip means don't know: it takes one tap, and is saved as not known", () => {
    const rig = started("asked");
    rig.wait(2000);
    const { time } = rig;
    rig.act("skip");
    expect(rig.view.prompt).toMatchObject({ number: 2, shownAtMs: time });
    rig.wait(100);
    expect(rig.settled[0].record).toMatchObject({ outcome: "skipped", hinted: true, done: null, moves: [] });
    expect(rig.view.prompt!.hinted).toBe(false);
    // Storage takes it as it is.
    const id = "11111111-1111-4111-8111-111111111111";
    expect(() => checkAttempt({ ...rig.settled[0].record, id, sessionId: id }, "It")).not.toThrow();
  });

  test("a lost connection does not count as asked, and none is needed once all are", () => {
    const rig = started("asked");
    const name = shown(rig);
    rig.turn(turns(name).slice(0, 3));
    rig.connect("disconnected");
    rig.connect();
    rig.snapshot();
    expect(rig.view.left).toBe(5);
    while (rig.view.left! > 1) doIt(rig);
    rig.answerMs = null;
    rig.act("skip");
    rig.connect("disconnected");
    expect(rig.view).toMatchObject({ phase: "stopped", left: 0 });
    expect(asked(rig).filter((each) => each === name)).toHaveLength(2);
  });

  test("he can still try the last one again, and then it goes on with the others", () => {
    const rig = started("asked");
    const [first] = [shown(rig)];
    fail(rig);
    const second = shown(rig);
    rig.act("retry-last");
    expect(shown(rig)).toBe(first);
    expect(rig.view.left).toBe(5);
    doIt(rig);
    expect(shown(rig)).toBe(second);
    while (rig.view.phase !== "stopped") doIt(rig);
    expect(asked(rig)).toHaveLength(6);
  });

  /** What the schedule makes of the round. */
  const gradesOf = (rig: Rig, name: string) => {
    const session = { ...newSession(), id: "s", endedAt: null, cube: "bluetooth" } as const;
    const attempts = rig.settled.map(({ record }) => ({ ...record, id: `a${record.number}`, sessionId: "s" }));
    return scheduleOf(cube, [session], attempts, { algorithms: [], nowMs: Date.parse("2028-01-01") }).cards.get(name)?.reviews.map(({ grade }) => grade);
  };

  test("Don't know by accident: Retry asks as if it had not been asked, and the first tap counts for nothing", () => {
    for (const before of [() => {}, (rig: Rig) => rig.act("pause"), (rig: Rig) => rig.turn(["U"])]) {
      const rig = started("asked");
      const first = shown(rig);
      rig.act("skip");
      rig.wait(500);
      before(rig);
      if (rig.view.phase === "paused") rig.act("resume");
      rig.act("retry-last");
      expect(rig.view.prompt).toMatchObject({ name: first, hinted: false });
      doIt(rig);
      expect(rig.settled.filter(({ record }) => record.case === first).map(({ record }) => [record.outcome, record.hinted])).toEqual([["skipped", true], ["correct", false]]);
      expect(gradesOf(rig, first)).toEqual(["good"]);
      while (rig.view.phase !== "stopped") doIt(rig);
      expect(new Set(asked(rig)).size).toBe(5);
    }
  });

  test("Retry after a real don't know changes nothing", () => {
    // He looked at the algorithm before he skipped, so it is shown again.
    const looked = started("asked");
    const first = shown(looked);
    looked.act("show-algorithm");
    looked.act("skip");
    looked.wait(100);
    looked.act("retry-last");
    expect(looked.view.prompt).toMatchObject({ name: first, hinted: true });
    doIt(looked);
    expect(gradesOf(looked, first)).toEqual([]);

    // He taps it a second time, or does something else.
    for (const again of [(rig: Rig) => rig.act("skip"), fail]) {
      const rig = started("asked");
      const name = shown(rig);
      rig.act("skip");
      rig.wait(100);
      rig.act("retry-last");
      again(rig);
      rig.wait(100);
      expect(gradesOf(rig, name)).toEqual([]);
    }
  });

  test("elsewhere, a pair that comes back after he looked and skipped is still a miss", () => {
    for (const cases of [FIVE.slice(0, 1), FIVE.slice(0, 2), FIVE]) {
      const rig = started("right", { cases });
      const name = shown(rig);
      rig.act("show-algorithm");
      rig.act("skip");
      rig.wait(100);
      while (rig.view.phase !== "stopped") doIt(rig);
      expect(gradesOf(rig, name)).toEqual(["again"]);
    }
  });

  test("it cannot put each pair beside its inverse", () => {
    expect(() => started("asked", { settings: { besideInverse: true } })).toThrow("sorting");
  });
});

describe("in a wrong orientation", () => {
  // The setting says orange in front. He has green there.
  const settings = { hold: { top: "U", front: "L" } } as const;
  const T0 = Date.parse("2027-01-04T08:00:00.000Z");
  const longAgo = (name: string): Attempt[] =>
    [-60, -50, -30].map((day, i) => ({ ...newAttempt("s"), id: `${name}${day}`, number: i + 1, case: name, done: name, promptedAt: new Date(T0 + day * DAY).toISOString() }));

  function grades(third: (rig: Rig) => void, wrong = 2) {
    const rig = Rig.started(cube, { cases: FIVE, once: "right", wall: T0, settings });
    const names: string[] = [];
    for (let i = 0; i < 3; i++) {
      const name = shown(rig);
      names.push(name);
      if (i >= wrong) {
        third(rig);
        break;
      }
      rig.turn(turns(name));
      rig.wait(700);
      if (shown(rig) === name) rig.act("skip");
      rig.wait(100);
    }
    rig.act("stop");
    rig.wait(3000);
    const sessions = [{ ...newSession(), id: "s", endedAt: null, cube: "bluetooth" as const }, { ...newSession(), id: "now", endedAt: null, cube: "bluetooth" as const, settings: { ...newSession().settings, ...settings } }];
    const attempts = [...names.flatMap(longAgo), ...rig.settled.map(({ record }) => ({ ...record, id: `n${record.number}`, sessionId: "now" }))];
    const { cards } = scheduleOf(cube, sessions, attempts, { algorithms: [], nowMs: T0 + DAY });
    return { last: rig.settled.at(-1)!.record, grades: names.map((name) => cards.get(name)!.reviews.slice(3).map(({ grade }) => grade)) };
  }

  test("the attempt that is stopped by taking the offer is the third, so none counts", () => {
    const done = grades((rig) => (rig.turn(turns(shown(rig))), rig.wait(700)));
    expect(done.last).toMatchObject({ outcome: "invalid", invalidReason: "stopped" });
    expect(done.grades).toEqual([[], [], []]);
    // Also if he paused first, or turned on because nothing happened.
    expect(grades((rig) => (rig.turn(turns(shown(rig))), rig.wait(700), rig.act("pause"))).grades).toEqual([[], [], []]);
    expect(grades((rig) => (rig.turn(turns(shown(rig))), rig.wait(700), rig.turn(["R", "U"]), rig.wait(700))).grades).toEqual([[], [], []]);
  });

  test("a pause in the middle of another attempt does not hide that three were right in one other orientation", () => {
    const done = grades((rig) => {
      rig.turn(["R", "U"]);
      rig.act("pause");
      rig.act("resume");
      rig.turn(turns(shown(rig)));
      rig.wait(700);
    });
    expect(done.grades.slice(0, 2)).toEqual([[], []]);
  });

  test("a stopped attempt that fits no other orientation is no third", () => {
    expect(grades((rig) => rig.turn(["R", "U"])).grades).toEqual([["again"], ["again"], []]);
    // Nor are two enough.
    expect(grades((rig) => (rig.turn(turns(shown(rig))), rig.wait(700)), 1).grades[0]).toEqual(["again"]);
  });
});

test("without `once`, nothing is counted, and it never ends", () => {
  const rig = started(null);
  for (let i = 0; i < 40; i++) doIt(rig);
  expect(rig.view).toMatchObject({ phase: "recall", left: null });
});

describe("the order in a round", () => {
  const SETTINGS: ChooseSettings = { avoidRecent: 3, missedAfter: 4, besideInverse: false };
  function run(list: readonly string[], seed: number, missed: (i: number) => boolean, settings = SETTINGS) {
    let chooser = newChooser(list, seededRandom(seed));
    let left = [...list];
    const order: { name: string; choices: string[] }[] = [];
    while (left.length > 0) {
      const next = chooseFrom(chooser, left, settings);
      order.push({ name: next.name, choices: left });
      const wasMissed = missed(order.length);
      chooser = noteResult(next.chooser, next.name, wasMissed, settings);
      if (!wasMissed) {
        chooser = forget(chooser, new Set([next.name]));
        left = left.filter((name) => name !== next.name);
      }
    }
    return order;
  }
  const withInverses = names.filter((name) => name < inverseCase(name)).slice(0, 10).flatMap((name) => [name, inverseCase(name)]);

  test("a pair is within 3 of its inverse only if nothing else is left", () => {
    let forced = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const order = run(withInverses, seed, (i) => i % 5 === 0);
      order.forEach(({ name, choices }, i) => {
        const lately = order.slice(Math.max(0, i - 3), i).map((each) => inverseCase(each.name));
        if (!lately.includes(name)) return;
        forced++;
        expect(choices.every((other) => lately.includes(other))).toBe(true);
      });
    }
    // One of two inverses comes early enough that this is rare.
    expect(forced).toBeLessThan(30);
  });

  test("a missed pair waits for four others while there are any, and then returns soon", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const order = run(names.slice(0, 40), seed, (i) => i === 3).map(({ name }) => name);
      const again = order.indexOf(order[2], 3);
      expect(again).toBeGreaterThanOrEqual(7);
      expect(again).toBeLessThan(11);
    }
  });

  test("with each pair beside its inverse, an inverse that is left comes next", () => {
    const order = run(withInverses, 7, () => false, { ...SETTINGS, besideInverse: true }).map(({ name }) => name);
    for (let i = 0; i < order.length; i += 2) expect(order[i + 1]).toBe(inverseCase(order[i]));
  });
});
