import { IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_SCHEME } from "../src/algs/lettering";
import { loadCube, type KPuzzle } from "../src/cube/state";
import { addAlgorithm, listAlgorithms, setMainAlgorithm, type NewAlgorithm } from "../src/storage/algorithms";
import { csvCell, exportAttemptsCsv } from "../src/storage/csv";
import { transact } from "../src/storage/database";
import { addAttempt, listAttempts, startSession } from "../src/storage/history";
import { readSettings, saveSettings } from "../src/storage/settings";
import { previewSheet, saveSheet } from "../src/storage/sheet";
import { exportTraining, importTraining, readTrainingFile, type CheckedTraining, type TrainingFile } from "../src/storage/transfer";
import { AA_BRACKET, AB, Aa, Ab, BA, freshBrowser, fromCube, newAttempt, newSession, open, sheet, typed } from "./storage-helpers";

let cube: KPuzzle;
let db: IDBDatabase;
beforeAll(async () => {
  cube = await loadCube();
});
beforeEach(async () => {
  freshBrowser();
  db = await open("one");
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function add(to: IDBDatabase, given: NewAlgorithm) {
  const result = await addAlgorithm(to, cube, given);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

async function fill(to: IDBDatabase) {
  await saveSettings(to, { hold: { top: "D", front: "F" } });
  await add(to, typed(AB, Aa));
  const second = await add(to, typed(AB, AA_BRACKET));
  await setMainAlgorithm(to, second.id);
  await add(to, fromCube(AB, Aa, Aa));
  await add(to, fromCube(BA, Ab));
  const session = await startSession(to, newSession());
  await addAttempt(to, newAttempt(session.id));
  await addAttempt(to, { ...newAttempt(session.id), outcome: "incorrect", done: BA });
  await addAttempt(to, { ...newAttempt(session.id), outcome: "incorrect", done: "other" });
}

const json = async (from: IDBDatabase) => {
  const result = await exportTraining(from, cube);
  expect(result.problems).toEqual([]);
  return result.json;
};
function read(text: string): CheckedTraining {
  const result = readTrainingFile(cube, text);
  if (!result.ok) throw new Error(result.problems.join());
  return result.training;
}

describe("JSON", () => {
  test.each(["merge", "replace"] as const)("into an empty database (%s) and out again is identical", async (mode) => {
    await fill(db);
    const file = await json(db);
    const other = await open("two");
    const summary = await importTraining(other, read(file), mode);
    expect(summary.added).toEqual({ algorithms: 4, sessions: 1, attempts: 3 });
    expect(await json(other)).toBe(file);
  });

  test("of an empty database round-trips too", async () => {
    const file = await json(db);
    const other = await open("two");
    await importTraining(other, read(file), "merge");
    expect(await json(other)).toBe(file);
  });

  test("importing the same file twice changes nothing", async () => {
    await fill(db);
    const training = read(await json(db));
    const other = await open("two");
    await add(other, typed(AB, Aa));
    for (const mode of ["merge", "replace"] as const) {
      await importTraining(other, training, mode);
      const once = await json(other);
      const again = await importTraining(other, training, mode);
      expect(await json(other)).toBe(once);
      if (mode === "merge") expect(again.added).toEqual({ algorithms: 0, sessions: 0, attempts: 0 });
    }
    expect(await json(other)).toBe(await json(db));
  });

  test("merge keeps what is here", async () => {
    await fill(db);
    const training = read(await json(db));
    const other = await open("two");
    const mine = await add(other, typed(AB, Aa));
    await saveSettings(other, { hold: { top: "F", front: "U" } });
    const summary = await importTraining(other, training, "merge");
    expect(summary).toMatchObject({ added: { algorithms: 3 }, unchanged: { algorithms: 1 }, settingsKept: ["hold"] });
    expect((await readSettings(other)).settings.hold).toEqual({ top: "F", front: "U" });
    const algorithms = await listAlgorithms(other, AB);
    expect(algorithms.filter(({ isMain }) => isMain)).toEqual([mine]);
    expect(algorithms).toHaveLength(3);
  });

  test("merge keeps an algorithm that was changed here", async () => {
    await fill(db);
    const training = read(await json(db));
    const [first] = (await listAlgorithms(db, AB)).filter(({ isMain }) => !isMain);
    await setMainAlgorithm(db, first.id);
    const before = await json(db);
    expect((await importTraining(db, training, "merge")).kept.algorithms).toBe(2);
    expect(await json(db)).toBe(before);
  });

  test("the same sheet on two devices does not double up when merged", async () => {
    const report = sheet(cube, [["", Ab], [Aa, ""]]);
    const other = await open("two");
    for (const each of [db, other]) await saveSheet(each, (await previewSheet(each, cube, report)).additions);
    const summary = await importTraining(other, read(await json(db)), "merge");
    expect(summary.unchanged.algorithms).toBe(2);
    expect(await listAlgorithms(other)).toHaveLength(2);
  });

  test("damaged records are left out of an export, and reported", async () => {
    await fill(db);
    await transact(db, "readwrite", ["attempts"], (tx) => {
      tx.objectStore("attempts").put({ id: "damaged", deviceName: "GAN12ui_1122" });
    });
    const { json: file, problems } = await exportTraining(db, cube);
    expect(problems).toHaveLength(1);
    expect(file).not.toContain("GAN12ui");
    expect(read(file).attempts).toHaveLength(3);
  });
});

describe("refused files", () => {
  let good: string;
  beforeEach(async () => {
    await fill(db);
    good = await json(db);
  });

  const changed = (change: (file: TrainingFile) => void) => {
    const file = JSON.parse(good) as TrainingFile;
    change(file);
    return JSON.stringify(file);
  };
  const id = "11111111-1111-4111-8111-111111111111";

  test.each<[string, () => string, RegExp]>([
    ["broken JSON", () => good.slice(0, -5), /damaged/],
    ["not an object", () => "null", /not a training export/],
    ["another format", () => changed((f) => Object.assign(f, { format: "smart-cube-capture" })), /not a training export/],
    ["an unknown version", () => changed((f) => Object.assign(f, { version: 2 })), /only read version 1/],
    ["a missing part", () => changed((f) => Reflect.deleteProperty(f, "attempts")), /no "attempts"/],
    ["a wrong type", () => changed((f) => Object.assign(f.attempts[1], { recallMs: "812" })), /attempts\[1\]\.recallMs is not a number/],
    ["a list that is not one", () => changed((f) => Object.assign(f, { sessions: {} })), /sessions is not a list/],
    ["an unknown field", () => changed((f) => Object.assign(f.sessions[0], { deviceName: "GAN12ui_1122" })), /does not know/],
    ["a bad setting", () => changed((f) => (f.settings.hold.front = "D")), /settings\.hold/],
    ["two main algorithms", () => changed((f) => f.algorithms.filter((a) => a.case === AB).forEach((a) => (a.isMain = true))), /second main/],
    ["an algorithm that does not do its case", () => changed((f) => (f.algorithms.find((a) => a.source === "typed")!.text = Ab)), /not UFR>UBL>UBR/],
    ["turns that do not do the case", () => changed((f) => (f.algorithms.find((a) => a.faceTurns)!.hold = { top: "U", front: "F" })), /faceTurns do/],
    ["an unknown session", () => changed((f) => (f.attempts[0].sessionId = id)), /unknown session/],
    ["a repeated id", () => changed((f) => (f.attempts[0].id = f.attempts[1].id)), /same id/],
    ["a repeated algorithm", () => changed((f) => f.algorithms.push({ ...f.algorithms.find((a) => a.source === "typed")!, id, isMain: false })), /second copy/],
  ])("%s", async (_, file, why) => {
    const result = readTrainingFile(cube, file());
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.problems[0]).toMatch(why);
    expect(await json(db)).toBe(good);
  });

  test.each(["merge", "replace"] as const)("a failure half-way through writing (%s) changes nothing", async (mode) => {
    const other = await open("two");
    await add(other, typed(BA, Ab));
    const before = await json(other);
    const training = read(good);
    const put = IDBObjectStore.prototype.put;
    let writes = 0;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (++writes === 8) throw new DOMException("made up", "QuotaExceededError");
      return put.apply(this, args);
    });
    await expect(importTraining(other, training, mode)).rejects.toMatchObject({ code: "full" });
    expect(writes).toBe(8);
    vi.restoreAllMocks();
    expect(await json(other)).toBe(before);
  });
});

describe("CSV", () => {
  /** The inverse of the rule in csv.ts, for cells without quotes. */
  const rowsOf = (csv: string) => {
    const [head, ...rows] = csv.trimEnd().split("\r\n").map((line) => line.split(","));
    return rows.map((row) => Object.fromEntries(row.map((cell, i) => [head[i], cell.replace(/^'/, "")])));
  };

  test("has the letters, and agrees with the attempts", async () => {
    await fill(db);
    const rows = rowsOf(await exportAttemptsCsv(db));
    const attempts = await listAttempts(db);
    expect(rows).toHaveLength(3);
    rows.forEach((row, i) => {
      expect(row).toMatchObject({ id: attempts[i].id, pair: "AB", moves: "R U' L L", moveMs: "0 null 180 240", recallMs: "812.5", holdTop: "U" });
    });
    expect(rows.map(({ donePair }) => donePair).sort()).toEqual(["", "AB", "BA"]);
  });

  test("letters that start a formula are made safe, and can be read back", async () => {
    await fill(db);
    for (const letter of ["=", "+", "-", "@", "'", "\uFF1D"]) {
      const lettering = { ...DEFAULT_SCHEME, corner: { ...DEFAULT_SCHEME.corner, UBL: letter } };
      expect(await saveSettings(db, { lettering })).toMatchObject({ ok: true });
      const csv = await exportAttemptsCsv(db);
      expect(csv).toContain(`,'${letter}B,`);
      expect(csv.split(/[,\n]/).filter((cell) => /^[=+\-@\uFF1D]/.test(cell))).toEqual([]);
      expect(rowsOf(csv)[0]).toMatchObject({ pair: `${letter}B`, moves: "R U' L L" });
    }
  });

  test("cells are quoted when they need it", () => {
    expect([null, 1.5, false, "a", 'a"b', ",A", "=1,2", "R U'"].map(csvCell)).toEqual([
      "", "1.5", "false", "a", '"a""b"', '",A"', `"'=1,2"`, "R U'",
    ]);
  });
});
