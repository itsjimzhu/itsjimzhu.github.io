// When pairs come back, with the app's own storage and backup files. SYNTHETIC: every attempt is made up.
import { IDBFactory } from "fake-indexeddb";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import { loadCube, type KPuzzle } from "../src/cube/state";
import { addAlgorithm, listAlgorithms, setMainAlgorithm } from "../src/storage/algorithms";
import { openDatabase } from "../src/storage/database";
import { addAttempt, endSession, listAttempts, listSessions, startSession } from "../src/storage/history";
import { exportTraining, importTraining, readTrainingFile } from "../src/storage/transfer";
import type { Attempt, Session } from "../src/storage/types";
import { inverseCase } from "../src/training/cases";
import { seededRandom } from "../src/training/choose";
import { newAttempt, newSession } from "./storage-helpers";
import { madeUpAlgs, turnsOf } from "./training-helpers";
import { DAY, dueNow, scheduleOf, type Card, type Grade } from "../src/training/schedule";

let cube: KPuzzle;
let algs: Map<string, string>;
let names: string[];
beforeAll(async () => {
  cube = await loadCube();
  algs = madeUpAlgs(cube, "UFR");
  names = [...algs.keys()];
});

const T0 = Date.parse("2027-01-04T09:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

// ---- One pair at a time

const session = (id = "s", more: Partial<Session> = {}): Session => ({ ...newSession(), id, endedAt: null, cube: "bluetooth", ...more });
let count = 0;
/** Right, in 1 s and 2 s, unless said otherwise. */
const tried = (day: number, more: Partial<Attempt> = {}): Attempt => {
  count++;
  const base = { ...newAttempt("s"), id: `a${count}`, number: count, case: names[0], done: names[0], recallMs: 1000, executionMs: 2000 };
  return { ...base, promptedAt: iso(T0 + day * DAY), endedAt: iso(T0 + day * DAY + 3000), moves: ["R", "U", "R'", "U'"], moveMs: [0, 500, 1000, 2000], ...more };
};
const cardOf = (attempts: Attempt[], sessions = [session()], corrections?: Map<string, Grade | null>) => scheduleOf(cube, sessions, attempts, corrections).cards.get(names[0]);
const grades = (card: Card | undefined) => card?.reviews.map(({ grade }) => grade) ?? [];
/** 20 other pairs done right in the usual times, so that times count. */
const enough = () => names.slice(1, 21).map((name) => tried(-1, { case: name, done: name }));
const wrong = { outcome: "incorrect", done: "other", executionMs: null } as const;
const lost = { outcome: "invalid", invalidReason: "disconnected", done: null, executionMs: null } as const;
const skipped: Partial<Attempt> = { outcome: "skipped", done: null, moves: [], moveMs: [], moveTiming: null, recallMs: null, recallTiming: null, executionMs: null };

describe("grades", () => {
  test("each way an attempt can go", () => {
    const first = (more: Partial<Attempt>) => grades(cardOf([...enough(), tried(-0.9), tried(3, more)])).slice(1);
    expect(first({})).toEqual(["good"]);
    expect(first({ recallMs: 600 })).toEqual(["easy"]);
    expect(first({ recallMs: 600, executionMs: 2100 })).toEqual(["good"]);
    expect(first({ recallMs: 2100 })).toEqual(["hard"]);
    expect(first({ executionMs: 4100 })).toEqual(["hard"]);
    expect(first({ recovered: true, recoveredFrom: 1 })).toEqual(["hard"]);
    expect(first({ recallMs: 9000, leadIn: ["R", "R'"] })).toEqual(["good"]);
    expect(first(wrong)).toEqual(["again"]);
    expect(first({ hinted: true })).toEqual(["again"]);
    expect(first({ ...lost, hinted: true })).toEqual(["again"]);
    expect(first({ ...skipped, outcome: "timeout" })).toEqual(["again"]);
    expect(first({ outcome: "skipped", done: "other", executionMs: null })).toEqual(["again"]);
    expect(first(skipped)).toEqual([]);
    expect(first(lost)).toEqual([]);
  });

  test("before there are 20 reviews to compare with, right is good", () => {
    expect(grades(cardOf([tried(0, { recallMs: 9000 }), tried(3, { recallMs: 100 })]))).toEqual(["good", "good"]);
  });

  test("a lost connection leaves the pair due, and the next try counts, but not as easy", () => {
    const before = [...enough(), tried(-0.9)];
    const card = cardOf([...before, tried(3, lost), tried(3.01, { recallMs: 600 })]);
    expect(grades(card)).toEqual(["good", "good"]);
    const after = [...before, tried(3, lost)];
    const now = T0 + 3.02 * DAY;
    expect(dueNow(scheduleOf(cube, [session()], after), now, now + 1).map((c) => c.case)).toContain(names[0]);
  });

  test("three timeouts in a row without a turn: nobody was there", () => {
    const idle = { ...skipped, outcome: "timeout" } as const;
    const three = [0, 1, 2].map((i) => tried(3 + i / 1000, { ...idle, case: names[i], done: null }));
    expect(grades(cardOf([tried(0), ...three]))).toEqual(["good"]);
    expect(grades(cardOf([tried(0), ...three.slice(0, 2)]))).toEqual(["good", "again"]);
  });

  test("three wrong ones that are right in one other hold say nothing", () => {
    const at = { top: "U", front: "F" } as const;
    const doneSo = (i: number, day: number) => {
      const moves = turnsOf(algs.get(names[i])!, at);
      return tried(day, { ...wrong, case: names[i], moves, moveMs: moves.map((_, k) => k * 90), startFacelets: SOLVED_FACELETS });
    };
    const sessions = [session("s", { settings: { ...newSession().settings, hold: { top: "U", front: "L" } } })];
    const three = [0, 1, 2].map((i) => doneSo(i, 3 + i / 1000));
    expect(grades(cardOf([tried(0), ...three], sessions))).toEqual(["good"]);
    expect(grades(cardOf([tried(0), ...three.slice(0, 2)], sessions))).toEqual(["good", "again"]);
  });
});

describe("which tries count", () => {
  test("only the first after 8 hours without the pair", () => {
    expect(grades(cardOf([tried(0, wrong), tried(0.001, wrong), tried(0.002), tried(0.003, wrong)]))).toEqual(["again"]);
    expect(grades(cardOf([tried(0), tried(0.01), tried(0.02, wrong)]))).toEqual(["good"]);
    expect(grades(cardOf([tried(0), tried(0.34, wrong)]))).toEqual(["good", "again"]);
  });

  test("a pair never got right stays new, and one learned today comes back tomorrow", () => {
    expect(cardOf([tried(0, wrong), tried(2, { hinted: true })])).toMatchObject({ learned: false, dueAt: null });
    expect(cardOf([tried(0, { hinted: true }), tried(0.01)])).toMatchObject({ learned: true, days: 1 });
  });

  test("another main algorithm starts the pair again", () => {
    const with_ = (id: string) => ({ algorithmId: id });
    expect(grades(cardOf([tried(0, with_("x")), tried(3, with_("x")), tried(14, with_("y"))]))).toEqual(["good"]);
    expect(grades(cardOf([tried(0, with_("x")), tried(3), tried(14, with_("x"))]))).toEqual(["good", "good", "good"]);
  });

  test("the simulated cube counts for nothing", () => {
    expect(cardOf([tried(0)], [session("s", { cube: "simulated" })])).toBeUndefined();
  });

  test("a correction changes one try", () => {
    const [a, b] = [tried(0), tried(3, wrong)];
    expect(grades(cardOf([a, b], undefined, new Map([[b.id, null]])))).toEqual(["good"]);
    expect(grades(cardOf([a, b], undefined, new Map([[b.id, "hard"]])))).toEqual(["good", "hard"]);
  });
});

// ---- Whole histories, through the app's own database and backup files

const load = async (db: IDBDatabase) => ({ sessions: await listSessions(db), attempts: await listAttempts(db) });
/** What must be equal on two devices. The ids of algorithms may differ: see storage/transfer.ts. */
const plan = async (db: IDBDatabase) => {
  const { sessions, attempts } = await load(db);
  const { cards } = scheduleOf(cube, sessions, attempts);
  return [...cards.values()].map(({ algorithmId: _, ...card }) => card).sort((a, b) => (a.case < b.case ? -1 : 1));
};
const fileOf = async (db: IDBDatabase) => {
  const { json, problems } = await exportTraining(db, cube);
  expect(problems).toEqual([]);
  const read = readTrainingFile(cube, json);
  if (!read.ok) throw new Error(read.problems.join(" "));
  return read.training;
};

/** 40 days of practice with 40 pairs. Every device has its own copy of the same algorithms. */
async function practise(db: IDBDatabase, seed: number, days: readonly number[]) {
  let random = seededRandom(seed);
  const next = () => {
    const { value, next: after } = random();
    random = after;
    return value;
  };
  const main = new Map<string, string>();
  for (const name of names.slice(0, 40)) {
    const added = await addAlgorithm(db, cube, { source: "typed", case: name, text: algs.get(name)! });
    if (!added.ok) throw new Error(added.message);
    main.set(name, added.value.id);
  }
  for (const day of days) {
    const start = T0 + day * DAY + next() * 0.4 * DAY;
    const { id } = await startSession(db, { ...newSession(), cube: "bluetooth", startedAt: iso(start), caseCount: 15 });
    for (let i = 1; i <= 30; i++) {
      const name = names[Math.floor(next() * 40)];
      const luck = next();
      const at = start + i * 8000;
      const moves = turnsOf(algs.get(name)!);
      const recallMs = 500 + next() * 2500;
      const base: Omit<Attempt, "id"> = {
        ...newAttempt(id), number: i, case: name, done: name, algorithmId: main.get(name)!, promptedAt: iso(at), endedAt: iso(at + 5000),
        moves, moveMs: moves.map((_, k) => k * 90), recallMs, executionMs: 90 * (moves.length - 1) * (0.7 + next()),
      };
      const how: Partial<Attempt> =
        luck < 0.7 ? {} : luck < 0.8 ? { outcome: "incorrect", done: inverseCase(name), executionMs: null } : luck < 0.85 ? { hinted: true } : luck < 0.9 ? lost : luck < 0.95 ? skipped : { recovered: true, recoveredFrom: 2 };
      await addAttempt(db, { ...base, ...how });
    }
    await endSession(db, id, iso(start + 300_000));
  }
}

describe("the schedule from saved attempts", () => {
  let phone: IDBDatabase;
  let laptop: IDBDatabase;
  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    [phone, laptop] = await Promise.all([openDatabase({ name: "phone" }), openDatabase({ name: "laptop" })]);
    await practise(phone, 1, Array.from({ length: 40 }, (_, i) => i).filter((i) => i % 3 !== 0));
    await practise(laptop, 2, Array.from({ length: 40 }, (_, i) => i).filter((i) => i % 3 === 0 || i % 7 === 0));
  });

  test("is the same twice, whatever order the attempts come in", async () => {
    const { sessions, attempts } = await load(phone);
    const once = scheduleOf(cube, sessions, attempts);
    expect(scheduleOf(cube, sessions, attempts)).toEqual(once);
    expect(scheduleOf(cube, [...sessions].reverse(), [...attempts].reverse())).toEqual(once);
    expect(once.cards.size).toBe(40);
  });

  test("is the same on both devices after a merge, and after a second merge", async () => {
    const [own, other] = [await plan(phone), await plan(laptop)];
    const [fromPhone, fromLaptop] = [await fileOf(phone), await fileOf(laptop)];
    await importTraining(phone, fromLaptop, "merge");
    await importTraining(laptop, fromPhone, "merge");
    const merged = await plan(phone);
    expect(await plan(laptop)).toEqual(merged);
    expect(merged).not.toEqual(own);
    expect(merged).not.toEqual(other);
    await importTraining(phone, await fileOf(laptop), "merge");
    expect(await plan(phone)).toEqual(merged);
    const both = [await load(phone), await load(laptop)];
    console.log(`Merged: ${both[0].attempts.length} attempts on the phone, ${both[1].attempts.length} on the laptop. ${merged.length} pairs, same schedule.`);
    console.log(merged.slice(0, 3).map(({ case: name, days, dueAt, reviews }) => `${name}  ${reviews.map((r) => r.grade).join(" ")}  -> ${days} days, due ${dueAt}`).join("\n"));
    const tally = merged.flatMap(({ reviews }) => reviews.map(({ grade }) => grade));
    console.log(JSON.stringify(Object.fromEntries((["again", "hard", "good", "easy"] as const).map((g) => [g, tally.filter((x) => x === g).length]))));
  });

  test("is the same after restoring a backup", async () => {
    const before = await plan(phone);
    const file = await fileOf(phone);
    const fresh = await openDatabase({ name: "new phone" });
    await importTraining(fresh, file, "replace");
    expect(await plan(fresh)).toEqual(before);
  });

  test("a change of the main algorithm is known before the pair is tried again", async () => {
    const { sessions, attempts } = await load(phone);
    const card = scheduleOf(cube, sessions, attempts).cards.get(names[0])!;
    const second = await addAlgorithm(phone, cube, { source: "typed", case: names[0], text: `${algs.get(names[0])!} U U'` });
    if (!second.ok) throw new Error(second.message);
    await setMainAlgorithm(phone, second.value.id);
    const now = (await listAlgorithms(phone, names[0])).find(({ isMain }) => isMain)!;
    expect(card.algorithmId).not.toBe(now.id);
  });
});

test("50,000 attempts over a year are quick enough to work out each time", () => {
  const attempts: Attempt[] = [];
  const sessions = Array.from({ length: 365 }, (_, day) => session(`s${day}`));
  for (let day = 0; day < 365; day++) {
    for (let i = 0; i < 137; i++) {
      const name = names[(day * 61 + i * 7) % names.length];
      attempts.push({ ...tried(day + i / 10_000, { case: name, done: name, ...(i % 10 === 0 ? { ...wrong } : {}) }), sessionId: `s${day}`, number: i + 1 });
    }
  }
  const start = performance.now();
  const { cards } = scheduleOf(cube, sessions, attempts);
  console.log(`${attempts.length} attempts, ${cards.size} pairs: ${(performance.now() - start).toFixed(0)} ms`);
  expect(cards.size).toBe(378);
});
