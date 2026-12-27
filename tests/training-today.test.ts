// Today's list, sorting and the weakest pairs. SYNTHETIC: every attempt is made up.
import { describe, expect, test } from "vitest";
import { loadCube } from "../src/cube/state";
import type { Attempt, Session } from "../src/storage/types";
import { inverseCase } from "../src/training/cases";
import { chanceAt, DAY, RULES, scheduleOf, type SavedAlgorithm } from "../src/training/schedule";
import { isNew, learnedSince, LIST_RULES, sortingOf, todayOf, weakestOf, type ListPair, type TodayOptions } from "../src/training/today";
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
/** Right, in 1 s and 2 s, unless said otherwise. With all around it, each takes 25 s, so a new pair takes about a minute. */
const tried = (name: string, day: number, more: Partial<Attempt> = {}): Attempt => {
  count++;
  const at = new Date(T0 + day * DAY).toISOString();
  return { ...newAttempt("s"), id: `a${count}`, number: count, case: name, done: name, recallMs: 1000, executionMs: 2000, promptedAt: at, endedAt: new Date(T0 + day * DAY + 25_000).toISOString(), ...more };
};
/** Two that do different things, for the tests with ids. */
const algorithms: SavedAlgorithm[] = ["old", "new"].map((id) => ({ id, text: null, faceTurns: null, hold: null }));
const known = { algorithms, nowMs: T0 + 1000 * DAY };
const wrong = { outcome: "incorrect", done: "other", executionMs: null } as const;
const dontKnow: Partial<Attempt> = { outcome: "skipped", hinted: true, done: null, moves: [], moveMs: [], moveTiming: null, recallMs: null, recallTiming: null, executionMs: null };
const pairsOf = (list: readonly string[], algorithmId: string | null = null): ListPair[] => list.map((name) => ({ case: name, algorithmId }));
const plan = (attempts: readonly Attempt[], pairs: readonly ListPair[], day: number, minutes = 10, mostNew?: number, more: Partial<TodayOptions<ListPair>> = {}) =>
  todayOf({ schedule: scheduleOf(cube, [session], attempts, { algorithms, nowMs: T0 + day * DAY }), pairs, minutes, nowMs: T0 + day * DAY, endOfDayMs: endOf(Math.floor(day)), mostNew, ...more });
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

describe("new ones", () => {
  test("half of the places are for those tried last, so that pairs he never gets right do not keep the others out", () => {
    const stuck = names.slice(0, 8);
    const attempts: Attempt[] = stuck.map((name, i) => tried(name, -1 + i * 0.001, wrong));
    const today = cases(plan(attempts, pairsOf(names), 0).fresh);
    expect(today).toEqual([...names.slice(4, 8), ...names.slice(8, 12)]);

    // He stops every round before anything is right. Every pair is asked all the same.
    const list = names.slice(0, 40);
    const met = new Set<string>();
    for (let day = 0; day < 40; day++) {
      const { fresh } = plan(attempts, pairsOf(list), day);
      expect(fresh).toHaveLength(8);
      fresh.forEach(({ case: name }, i) => (met.add(name), attempts.push(tried(name, day + i * 0.001, wrong))));
    }
    expect(met.size).toBe(40);
  });

  test("with one place, it changes sides every day", () => {
    const attempts = [tried(names[0], -1, wrong)];
    const days = [0, 1, 2, 3].map((day) => cases(plan(attempts, pairsOf(names), day, 10, 1).fresh)[0]);
    expect(new Set(days)).toEqual(new Set([names[0], names[1]]));
    expect(days[0]).not.toBe(days[1]);
    expect(days.slice(2)).toEqual(days.slice(0, 2));
  });

  test("the limit is for the day: those learned since the morning count, in all rounds and of both kinds", () => {
    const startOfDay = endOf(-1);
    const learn = (name: string, day: number) => [tried(name, day, { hinted: true }), tried(name, day + 0.001)];
    const attempts = [
      ...learn(names[0], -0.5), ...learn(names[1], 0.1), ...learn("UF>UB>UR", 0.2),
      // Tried yesterday, right today. Known before. And only a repeat.
      tried(names[2], -1, wrong), tried(names[2], 0.1), tried(names[3], 0.1), tried(names[0], 0.2),
      // Not right yet.
      tried(names[4], 0.1, wrong),
    ];
    const learned = learnedSince(scheduleOf(cube, [session], attempts, known), startOfDay);
    expect(learned).toBe(3);
    expect(plan(attempts, pairsOf(names), 0.3, 10, undefined, { newToday: learned }).fresh).toHaveLength(5);
    expect(plan(attempts, pairsOf(names), 0.3, 10, undefined, { newToday: 20 }).fresh).toEqual([]);

    const rounds: Attempt[] = [];
    const counts = [0, 1, 2].map((i) => {
      const newToday = learnedSince(scheduleOf(cube, [session], rounds, known), startOfDay);
      const { fresh } = plan(rounds, pairsOf(names), i * 0.02, 10, undefined, { newToday });
      rounds.push(...fresh.flatMap(({ case: name }) => learn(name, i * 0.02)));
      return fresh.length;
    });
    expect(counts).toEqual([8, 0, 0]);
  });

  test("they count with his own time once he has learned ten", () => {
    const learn = (name: string, i: number, ms: number) => {
      const day = -5 + i * 0.01;
      const ended = new Date(T0 + day * DAY + ms).toISOString();
      return [tried(name, day, { hinted: true, endedAt: ended }), tried(name, day + 0.005)];
    };
    const minutesFor = (many: number, ms: number) => {
      const attempts = names.slice(0, many).flatMap((name, i) => learn(name, i, ms));
      // None of them is asked for here.
      const { fresh, estimateMs } = plan(attempts, pairsOf(names.slice(100)), 0);
      return [fresh.length, estimateMs / fresh.length / 60_000];
    };
    expect(minutesFor(9, 125_000)).toEqual([8, 1]);
    // 125 s and 25 s, and a fifth for the rest.
    expect(minutesFor(10, 125_000)).toEqual([3, 3]);
    // The last one may run over by half of its time, but not by more.
    expect(minutesFor(10, 141_000)[0]).toBe(3);
    expect(minutesFor(10, 146_000)[0]).toBe(3);
    expect(minutesFor(10, 215_000)[0]).toBe(2);
    // Longer than the round: still one.
    expect(minutesFor(10, 1_000_000)[0]).toBe(1);
    expect(LIST_RULES.newMs).toBe(60_000);
  });
});

test("another algorithm makes a pair new only while the one before still exists", () => {
  const schedule = scheduleOf(cube, [session], [tried(names[0], -3, { algorithmId: "old" }), tried(names[1], -3, { algorithmId: "gone" })], known);
  expect(isNew(schedule, { case: names[0], algorithmId: "new" })).toBe(true);
  expect(isNew(schedule, { case: names[1], algorithmId: "new" })).toBe(false);
  expect(isNew(schedule, { case: names[0], algorithmId: "not read yet" })).toBe(false);
});

describe("sorting", () => {
  const sort = (attempts: readonly Attempt[], list: readonly string[] = names, minutes = 10) =>
    sortingOf({ schedule: scheduleOf(cube, [session], attempts, known), pairs: pairsOf(list), minutes });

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
    const { cards } = scheduleOf(cube, [session], attempts, known);
    const days = [...cards.values()].map((card) => card.days!);
    const perDay = new Map<number, number>();
    for (const day of days) perDay.set(day, (perDay.get(day) ?? 0) + 1);
    expect(Math.max(...perDay.values())).toBe(RULES.knownADay);
    expect([Math.min(...days), Math.max(...days)]).toEqual([2, 17]);
    expect(scheduleOf(cube, [session], [...attempts].reverse(), known).cards).toEqual(cards);
    // One more changes nothing for the others.
    const { cards: more } = scheduleOf(cube, [session], [...attempts, tried("UF>UB>UR", 0.5)], known);
    for (const name of names) expect(more.get(name)).toEqual(cards.get(name));
  });

  test("those he only just knew come back first, also if he goes on sorting for days", () => {
    for (const perDay of [378, 60]) {
      // Every sixth took nearly twice as long as usual.
      const isSlow = (i: number) => i % 6 === 5;
      const attempts = names.map((name, i) => tried(name, Math.floor(i / perDay) + (i % perDay) * 0.0001, isSlow(i) ? { recallMs: 1900 } : {}));
      const { cards } = scheduleOf(cube, [session], attempts, known);
      const waits = (slow: boolean) => names.filter((_, i) => isSlow(i) === slow).map((name) => cards.get(name)!.days!);
      expect(Math.max(...waits(true))).toBeLessThanOrEqual(perDay === 378 ? 4 : 3);
      expect(Math.max(...waits(false))).toBeLessThanOrEqual(17);
      const perDate = new Map<string, number>();
      for (const { dueAt } of cards.values()) perDate.set(dueAt!.slice(0, 10), (perDate.get(dueAt!.slice(0, 10)) ?? 0) + 1);
      expect(Math.max(...perDate.values())).toBe(RULES.knownADay);
    }
  });

  test("a pair that was tried before, or that was hard, does not wait in that queue", () => {
    const [last] = names.slice(-1);
    const many = names.slice(0, 200).map((name, i) => tried(name, i * 0.0001));
    const daysOf = (more: Attempt[]) => scheduleOf(cube, [session], [...many, ...more], known).cards.get(last)!.days;
    expect(daysOf([tried(last, 0.1)])).toBe(10);
    expect(daysOf([tried(last, 0.1, { recovered: true, recoveredFrom: 1 })])).toBe(1);
    expect(daysOf([tried(last, -1, wrong), tried(last, 0.1)])).toBe(2);
    // Nor do hard ones, however many there are.
    const hard = names.slice(200, 240).map((name) => tried(name, 0.05, { recovered: true, recoveredFrom: 1 }));
    const { cards } = scheduleOf(cube, [session], hard, known);
    expect(hard.map((attempt) => cards.get(attempt.case)!.days)).toEqual(hard.map(() => 1));
  });
});

describe("weakest", () => {
  test("learned pairs by the chance to recall them now, lowest first", () => {
    const next = random(8);
    const list = names.slice(0, 30);
    const attempts = list.flatMap((name) => [0, 1, 2, 3].map(() => tried(name, -20 + 20 * next(), next() < 0.7 ? {} : wrong)));
    const schedule = scheduleOf(cube, [session], attempts, known);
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
    const order = (all: Attempt[]) => cases(weakestOf({ schedule: scheduleOf(cube, [session], all, known), pairs, nowMs: T0 + 1000 }));
    const [first] = order(attempts);
    expect(order([...attempts, tried(first, 0)]).at(-1)).toBe(first);
    expect(order([...attempts, tried(c, 0, { algorithmId: "old" })])).not.toContain(c);
  });
});
