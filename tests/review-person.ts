// A made-up person who practises every day, with the real schedule, lists, trainer and tracker.
// SYNTHETIC: how he remembers and how fast he is are guesses, as in the study (SC-015A).
import { sticker } from "../src/algs/stickers";
import type { QuarterTurn } from "../src/cube/moves";
import { solvedState, type CubeState, type KPuzzle } from "../src/cube/state";
import type { Attempt, Session } from "../src/storage/types";
import { pairOfCase } from "../src/training/cases";
import { DAY, scheduleOf } from "../src/training/schedule";
import type { Once } from "../src/training/session";
import { learnedSince, LIST_RULES, sortingOf, todayOf, type ListPair } from "../src/training/today";
import { random } from "./algs-helpers";
import { newSession } from "./storage-helpers";
import { Rig, undo } from "./training-helpers";

export interface PersonOptions {
  cube: KPuzzle;
  /** The turns for every pair. */
  algs: ReadonlyMap<string, readonly QuarterTurn[]>;
  /** How many of them he knows from before. */
  knows: number;
  minutes: number;
  days: number;
  seed: number;
  /** Sorts everything on the first day, whatever it takes. */
  sortAtOnce?: boolean;
}

export interface DayLog {
  day: number;
  /** On the cube, with 15% for pauses. */
  minutes: number;
  reviews: number;
  /** Of those, right at the first try. */
  right: number;
  /** Sorted, and those that he turned out to know. */
  sorted: number;
  knew: number;
  learned: number;
  /** Due, but too many for the day. */
  tooMany: number;
  /** Due when the day began. */
  due: number;
  /** How many he would get right today, by his real memory. */
  can: number;
  /** Learned, as the app sees it. */
  appKnows: number;
  scheduleMs: number;
}

interface Memory {
  /** Days until the chance falls to 90%. 0 if he never learned it. */
  strength: number;
  ease: number;
  lastDay: number;
}

const PAUSES = 1.15;
const T0 = Date.parse("2027-01-04T08:00:00.000Z");

export function live({ cube, algs, knows, minutes, days, seed, sortAtOnce = false }: PersonOptions) {
  const next = random(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const pairs: ListPair[] = [...algs.keys()].map((name) => ({ case: name, algorithmId: null }));
  const kinds = [pairs.filter((p) => kindOf(p) === "corner"), pairs.filter((p) => kindOf(p) === "edge")];
  const shuffled = pairs.map((p) => ({ p, at: next() })).sort((a, b) => a.at - b.at).map(({ p }) => p.case);
  const memory = new Map<string, Memory>(
    shuffled.map((name, i) => [
      name,
      { ease: Math.exp(0.4 * normal()), strength: i < knows ? 60 * Math.exp(normal()) : 0, lastDay: i < knows ? -30 * next() : 0 },
    ]),
  );
  const chance = ({ strength, lastDay }: Memory, day: number) =>
    strength === 0 ? 0 : (1 + (0.2346 * Math.max(0, day - lastDay)) / strength) ** -0.5;

  const sessions: Session[] = [];
  const attempts: Attempt[] = [];
  const log: DayLog[] = [];
  let truth: CubeState = solvedState(cube);

  /** One round to its end. */
  function round(list: readonly ListPair[], once: Once, day: number, startMs: number, row: DayLog): number {
    const rig = Rig.started(cube, { cases: list.map((p) => p.case), once, start: truth, seed: Math.floor(next() * 1e9), wall: startMs });
    const met = new Set<string>();
    const from = attempts.length;
    const id = `s${sessions.length}`;
    sessions.push({ ...newSession(), id, endedAt: null, cube: "bluetooth", startedAt: new Date(startMs).toISOString(), caseCount: list.length });
    for (let guard = 0; rig.view.phase !== "stopped"; guard++) {
      if (guard > 50 * list.length + 100) throw new Error("The round does not end.");
      const { prompt } = rig.view;
      if (!prompt) {
        rig.wait(100);
        continue;
      }
      const { name } = prompt;
      const his = memory.get(name)!;
      const turns = algs.get(name)!;
      const isFirst = !met.has(name);
      met.add(name);
      const gap = 80 + next() * 60;
      if (next() < 0.005) {
        rig.turn(turns.slice(0, 3));
        rig.connect("disconnected");
        rig.wait(3000);
        rig.connect();
        rig.snapshot();
        if (isFirst) met.delete(name);
        continue;
      }
      const odds = chance(his, day);
      const knowsIt = next() < odds * (isFirst ? 0.99 : 0.95);
      if (knowsIt) {
        rig.wait(1200 * Math.exp(0.4 * normal()) * (1 + 2 * (1 - odds)));
        rig.turn(turns, gap);
        if (isFirst) his.strength *= 1 + 11 * his.ease * his.strength ** -0.15 * (Math.exp(1.5 * (1 - odds)) - 1);
      } else if (once === "asked") {
        rig.wait(3000);
        rig.act("skip");
        continue;
      } else {
        if (his.strength > 0 && next() < 0.3) {
          // Does something else first, and is told so.
          rig.wait(2500);
          rig.turn(undo(turns), gap);
          rig.wait(1500);
        } else {
          rig.wait(3000);
          rig.act("show-algorithm");
          rig.wait(his.strength === 0 ? 35_000 : 8_000);
          rig.turn(turns, gap * 3);
        }
        his.strength = his.strength === 0 ? 1.5 * Math.exp(0.5 * normal()) : Math.max(0.8, Math.sqrt(his.strength) * 0.7);
      }
      his.lastDay = day;
    }
    truth = rig.truth;
    for (const { record } of rig.settled) attempts.push({ ...record, id: `a${attempts.length}`, sessionId: id });
    const seen = new Set<string>();
    for (const { case: name, outcome, hinted } of attempts.slice(from)) {
      if (outcome === "invalid" || seen.has(name)) continue;
      seen.add(name);
      if (once === "asked") row.sorted++;
      else row.reviews++;
      if (outcome === "correct" && !hinted) row[once === "asked" ? "knew" : "right"]++;
    }
    return rig.time;
  }

  for (let day = 0; day < days; day++) {
    const morning = T0 + day * DAY + next() * 2 * 3_600_000;
    const endOfDayMs = T0 + day * DAY + 20 * 3_600_000;
    const row: DayLog = { day, minutes: 0, reviews: 0, right: 0, sorted: 0, knew: 0, learned: 0, tooMany: 0, due: 0, can: 0, appKnows: 0, scheduleMs: 0 };
    let usedMs = 0;
    const left = () => minutes - (usedMs * PAUSES) / 60_000;
    const now = () => morning + usedMs * PAUSES + 1000;
    const read = () => {
      const began = performance.now();
      const schedule = scheduleOf(cube, sessions, attempts, { algorithms: [], nowMs: now() });
      row.scheduleMs = Math.max(row.scheduleMs, performance.now() - began);
      return schedule;
    };
    const today = [...(day % 2 ? kinds : [...kinds].reverse())];
    let schedule = read();
    const plan = (list: readonly ListPair[], time: number, mostNew?: number) =>
      todayOf({ schedule, pairs: list, minutes: time, nowMs: now(), endOfDayMs, mostNew, newToday: learnedSince(schedule, endOfDayMs - DAY) });
    // For the day, not for the round.
    const newADay = Math.min(LIST_RULES.mostNew, Math.round(minutes * LIST_RULES.newEachMinute));
    const before = [...schedule.cards.values()].filter((card) => card.learned).length;
    row.due = today.reduce((sum, list) => sum + plan(list, minutes).due.length + plan(list, minutes).dueLeft, 0);
    const isSorting = knows > 0 && today.some((list) => sortingOf({ schedule, pairs: list, minutes }).left > 0);

    today.forEach((list, i) => {
      // Two rounds, one of each kind. The second has all the time that is left.
      const time = i === 0 ? minutes / 2 : left();
      if (time < 0.5) return;
      const { due, fresh } = plan(list, time, isSorting ? 0 : newADay);
      if (due.length + fresh.length === 0) return;
      usedMs += round([...due, ...fresh], "right", day, now(), row);
      schedule = read();
    });
    for (const list of isSorting ? today : []) {
      for (let more = true; more; ) {
        const { chosen } = sortingOf({ schedule, pairs: list, minutes: sortAtOnce ? 1000 : left() });
        more = sortAtOnce && chosen.length > 0;
        if (chosen.length === 0 || (!sortAtOnce && left() < 0.5)) break;
        usedMs += round(chosen, "asked", day, now(), row);
        schedule = read();
      }
    }
    row.tooMany = today.reduce((sum, list) => sum + plan(list, minutes, 0).due.length + plan(list, minutes, 0).dueLeft, 0);
    row.minutes = (usedMs * PAUSES) / 60_000;
    row.can = [...memory.values()].reduce((sum, his) => sum + chance(his, day + 0.5), 0);
    row.appKnows = [...schedule.cards.values()].filter((card) => card.learned).length;
    row.learned = row.appKnows - before;
    log.push(row);
  }
  return { log, sessions, attempts, pairs };
}

const kindOf = ({ case: name }: ListPair) => sticker(pairOfCase(name).buffer).kind;
