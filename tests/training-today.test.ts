// Today's list, sorting and the weakest pairs. SYNTHETIC: every attempt is made up.
import { describe, expect, test } from "vitest";
import { loadCube } from "../src/cube/state";
import type { Attempt, Session } from "../src/storage/types";
import { inverseCase } from "../src/training/cases";
import { chanceAt, DAY, RULES, scheduleOf } from "../src/training/schedule";
import { sortingOf, todayOf, weakestOf, type ListPair } from "../src/training/today";
import { random } from "./algs-helpers";
import { newAttempt, newSession } from "./storage-helpers";
import { madeUpAlgs } from "./training-helpers";

const cube = await loadCube();
const names = [...madeUpAlgs(cube, "UFR").keys()].sort();
const HOUR = DAY / 24;
/** 8 in the morning of day 0. His days end at 4 in the morning. */
const T0 = Date.parse("2027-01-04T08:00:00.000Z");
const endOf = (day: number) => T0 + day * DAY + 20 * HOUR;
const session: Session = { ...newSession(), id: "s", endedAt: null, cube: "bluetooth" };

let count = 0;
/** Right, in 1 s and 2 s, unless said otherwise. */
const tried = (name: string, day: number, more: Partial<Attempt> = {}): Attempt => {
  count++;
  const at = new Date(T0 + day * DAY).toISOString();
  return { ...newAttempt("s"), id: `a${count}`, number: count, case: name, done: name, recallMs: 1000, executionMs: 2000, promptedAt: at, endedAt: at, ...more };
};
const wrong = { outcome: "incorrect", done: "other", executionMs: null } as const;
const dontKnow: Partial<Attempt> = { outcome: "skipped", hinted: true, done: null, moves: [], moveMs: [], moveTiming: null, recallMs: null, recallTiming: null, executionMs: null };
const pairsOf = (list: readonly string[], algorithmId: string | null = null): ListPair[] => list.map((name) => ({ case: name, algorithmId }));
const plan = (attempts: readonly Attempt[], pairs: readonly ListPair[], day: number, minutes = 10, mostNew?: number) =>
  todayOf({ schedule: scheduleOf(cube, [session], attempts), pairs, minutes, nowMs: T0 + day * DAY, endOfDayMs: endOf(day), mostNew });
const cases = (list: readonly ListPair[]) => list.map((pair) => pair.case);
/** Learned on day -5 with help, right on day -4, so due again on day -2. */
const learnedLongAgo = (list: readonly string[]) => list.flatMap((name) => [tried(name, -5, { hinted: true }), tried(name, -4.99), tried(name, -4)]);

describe("today", () => {
  test("nothing done yet: only new ones, as many as the minutes allow, in the order given", () => {
    for (const [minutes, most] of [[5, 4], [10, 8], [20, 15]]) {
      const today = plan([], pairsOf(names), 0, minutes);
      expect(cases(today.fresh)).toEqual(names.slice(0, most));
      expect(today).toMatchObject({ due: [], dueLeft: 0, freshLeft: 378 - most, estimateMs: most * 60_000 });
    }
    expect(plan([], pairsOf(names), 0, 10, 0).fresh).toEqual([]);
  });

  test("more due than fits: the weakest now, the rest next time, and new ones wait", () => {
    const known = names.slice(0, 100);
    const attempts = learnedLongAgo(known);
    // These were wrong the last time, so they are weaker.
    const weak = known.slice(50, 60);
    attempts.push(...weak.map((name) => tried(name, -3, wrong)));
    const today = plan(attempts, pairsOf(names), 0, 5);
    // 1.5 times 3 s for each, in 5 minutes.
    expect(today.due).toHaveLength(66);
    expect(today).toMatchObject({ dueLeft: 34, fresh: [], freshLeft: 278, estimateMs: 66 * 4500 });
    expect(cases(today.due.slice(0, 10)).sort()).toEqual(weak);
  });

  test("new ones only for the time that the due ones leave", () => {
    const known = names.slice(0, 40);
    const today = plan(learnedLongAgo(known), pairsOf(names), 0, 5);
    // 40 take 3 minutes, so two new ones fit.
    expect(today.due).toHaveLength(40);
    expect(cases(today.fresh)).toEqual(names.slice(40, 42));
  });

  test("before there are 20 times to go by, a review counts as 8 seconds", () => {
    expect(plan(learnedLongAgo(names.slice(0, 5)), pairsOf(names.slice(0, 5)), 0).estimateMs).toBe(40_000);
  });

  test("of new ones, a changed main algorithm comes first, then those tried but never right", () => {
    const [a, b, c, d] = names;
    const attempts = [tried(c, -3, wrong), tried(d, -3, { algorithmId: "old" }), tried(a, -3, { algorithmId: "same" })];
    const today = plan(attempts, [...pairsOf([a], "same"), ...pairsOf([b, c]), ...pairsOf([d], "new")], 0);
    expect(cases(today.due)).toEqual([a]);
    expect(cases(today.fresh)).toEqual([d, c, b]);
    // An algorithm that is not the main one is no change.
    expect(cases(plan(attempts, pairsOf([d]), 0).due)).toEqual([d]);
  });

  test("after the round nothing is due, and it says how many come tomorrow and later", () => {
    const [a, b, c] = names;
    const attempts = [...learnedLongAgo([a, b]), tried(a, 0, wrong), tried(b, 0), tried(c, 0.001, { hinted: true }), tried(c, 0.002)];
    const { due, fresh, ahead } = plan(attempts, pairsOf([a, b, c]), 0.01);
    expect([due, fresh]).toEqual([[], []]);
    expect(ahead[0]).toBe(2);
    expect(ahead.reduce((x, y) => x + y)).toBe(3);
    expect(ahead).toHaveLength(RULES.mostDays + 1);
  });

  test("a pair is due from the morning, whatever the hour of its date, but not within 8 hours", () => {
    const [a] = names;
    const evening = [tried(a, 0.5, { hinted: true }), tried(a, 0.501)];
    expect(plan(evening, pairsOf([a]), 1).due).toHaveLength(1);
    // Drilled again before breakfast.
    const early = [...evening, tried(a, 0.8)];
    expect(plan(early, pairsOf([a]), 1)).toMatchObject({ due: [], fresh: [] });
    expect(plan(early, pairsOf([a]), 1).ahead[0]).toBe(1);
    expect(plan(early, pairsOf([a]), 1.2).due).toHaveLength(1);
  });

  test("after a week away, all are due once, and he just goes on", () => {
    const known = names.slice(0, 60);
    const attempts = learnedLongAgo(known);
    const today = plan(attempts, pairsOf(known), 7);
    expect(today.due.length + today.dueLeft).toBe(60);
    expect(today.ahead.every((n) => n === 0)).toBe(true);
    const done = [...attempts, ...today.due.map((pair) => tried(pair.case, 7))];
    expect(plan(done, pairsOf(known), 7.01).due).toEqual([]);
  });

  test("a pair without an algorithm now is in no list, and with no pairs there is nothing", () => {
    expect(plan(learnedLongAgo([names[0]]), [], 0)).toMatchObject({ due: [], fresh: [], dueLeft: 0, freshLeft: 0, estimateMs: 0 });
  });
});

describe("sorting", () => {
  const sort = (attempts: readonly Attempt[], list: readonly string[] = names, minutes = 10) =>
    sortingOf({ schedule: scheduleOf(cube, [session], attempts), pairs: pairsOf(list), minutes });

  test("is offered while over 100 were never tried", () => {
    expect(sort([])).toMatchObject({ left: 378, isWorthIt: true });
    expect(sort([], names.slice(0, 100)).isWorthIt).toBe(false);
  });

  test("stopping and going on asks none twice, and never a pair and its inverse in one round", () => {
    const attempts: Attempt[] = [];
    const next = random(3);
    let rounds = 0;
    const order: string[] = [];
    for (let left = 378; left > 0; rounds++) {
      const sorting = sort(attempts);
      expect(sorting.left).toBe(left);
      const list = cases(sorting.chosen);
      expect(list.some((name) => list.includes(inverseCase(name)))).toBe(false);
      // He stops half-way through some rounds.
      const done = list.slice(0, Math.ceil(list.length * (rounds % 2 ? 1 : 0.5)));
      attempts.push(...done.map((name) => tried(name, rounds * 0.01 + attempts.length * 1e-6, next() < 0.8 ? {} : dontKnow)));
      order.push(...done);
      left -= done.length;
    }
    expect(new Set(order).size).toBe(378);
    expect(order).toHaveLength(378);
    // Far apart, although each round is mixed again.
    const apart = order.map((name, i) => Math.abs(order.indexOf(inverseCase(name)) - i));
    expect(Math.min(...apart)).toBeGreaterThan(100);
  });

  test("ones he does not know are new, first in the queue, and not due tomorrow", () => {
    const [a, b, c] = [names[0], names[200], names[300]];
    const attempts = [tried(b, 0, dontKnow), tried(c, 0.001, wrong), tried(a, 0.002)];
    const tomorrow = plan(attempts, pairsOf(names), 1);
    expect(tomorrow.due).toEqual([]);
    expect(cases(tomorrow.fresh).slice(0, 2)).toEqual([b, c]);
    expect(cases(tomorrow.fresh)).not.toContain(a);
  });

  test("Skip elsewhere says nothing, so that pair is still to be sorted, and so is one with a lost connection", () => {
    const skipped = { ...dontKnow, hinted: false };
    expect(sort([tried(names[0], 0, skipped)]).left).toBe(378);
    expect(sort([tried(names[0], 0, { outcome: "invalid", invalidReason: "disconnected", done: null, executionMs: null })]).left).toBe(378);
    expect(sort([tried(names[0], 0, dontKnow)]).left).toBe(377);
  });

  test("of those he knows, at most 25 come back on one day, in whatever order the attempts come", () => {
    const attempts = names.map((name, i) => tried(name, i * 0.0001));
    const { cards } = scheduleOf(cube, [session], attempts);
    const days = [...cards.values()].map((card) => card.days!);
    const perDay = new Map<number, number>();
    for (const day of days) perDay.set(day, (perDay.get(day) ?? 0) + 1);
    expect(Math.max(...perDay.values())).toBe(RULES.knownADay);
    expect([Math.min(...days), Math.max(...days)]).toEqual([2, 17]);
    expect(scheduleOf(cube, [session], [...attempts].reverse()).cards).toEqual(cards);
    // One more changes nothing for the others.
    const { cards: more } = scheduleOf(cube, [session], [...attempts, tried("UF>UB>UR", 0.5)]);
    for (const name of names) expect(more.get(name)).toEqual(cards.get(name));
  });

  test("a pair that was tried before, or that was hard, does not wait in that queue", () => {
    const [last] = names.slice(-1);
    const many = names.slice(0, 200).map((name, i) => tried(name, i * 0.0001));
    const daysOf = (more: Attempt[]) => scheduleOf(cube, [session], [...many, ...more]).cards.get(last)!.days;
    expect(daysOf([tried(last, 0.1)])).toBe(10);
    expect(daysOf([tried(last, 0.1, { recovered: true, recoveredFrom: 1 })])).toBe(1);
    expect(daysOf([tried(last, -1, wrong), tried(last, 0.1)])).toBe(2);
  });
});

describe("weakest", () => {
  test("learned pairs by the chance to recall them now, lowest first", () => {
    const next = random(8);
    const list = names.slice(0, 30);
    const attempts = list.flatMap((name) => [0, 1, 2, 3].map(() => tried(name, -20 + 20 * next(), next() < 0.7 ? {} : wrong)));
    const schedule = scheduleOf(cube, [session], attempts);
    const weakest = cases(weakestOf({ schedule, pairs: pairsOf(names), nowMs: T0 }));
    expect(weakest.length).toBeGreaterThan(20);
    expect(weakest.every((name) => schedule.cards.get(name)!.learned)).toBe(true);
    const chances = weakest.map((name) => chanceAt(schedule.cards.get(name)!, T0));
    expect(chances).toEqual([...chances].sort((a, b) => a - b));
  });

  test("one that was just done goes to the end, and one with a new main algorithm is not learned", () => {
    const [a, b, c] = names;
    const attempts = learnedLongAgo([a, b, c]);
    const pairs = [...pairsOf([a, b]), ...pairsOf([c], "new")];
    const order = (all: Attempt[]) => cases(weakestOf({ schedule: scheduleOf(cube, [session], all), pairs, nowMs: T0 + 1000 }));
    const [first] = order(attempts);
    expect(order([...attempts, tried(first, 0)]).at(-1)).toBe(first);
    expect(order([...attempts, tried(c, 0, { algorithmId: "old" })])).not.toContain(c);
  });
});
