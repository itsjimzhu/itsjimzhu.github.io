import { IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_SCHEME } from "../src/algs/lettering";
import { loadCube, type KPuzzle } from "../src/cube/state";
import { addAlgorithm, deleteAlgorithm, listAlgorithms, setMainAlgorithm, type NewAlgorithm } from "../src/storage/algorithms";
import { csvCell, exportAttemptsCsv } from "../src/storage/csv";
import { STORES, done, transact, type StoreName } from "../src/storage/database";
import { addAttempt, addSolve, endSession, listAttempts, listSessions, startSession } from "../src/storage/history";
import { DEFAULT_SETTINGS, readSettings, saveSettings } from "../src/storage/settings";
import { previewSheet, saveSheet } from "../src/storage/sheet";
import {
  MAX_FILE_LENGTH, exportTraining, importTraining, previewImport, readTrainingFile, type CheckedTraining, type TrainingFile,
} from "../src/storage/transfer";
import type { Settings } from "../src/storage/types";
import { AA_BRACKET, AB, Aa, Ab, BA, freshBrowser, fromCube, newAttempt, newSession, newSolve, open, sheet, typed } from "./storage-helpers";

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

/** As a page does that has just read them. */
const save = async (to: IDBDatabase, changes: Partial<Settings>) => saveSettings(to, changes, (await readSettings(to)).settings);

const putRaw = (to: IDBDatabase, store: StoreName, row: unknown) =>
  transact(to, "readwrite", [store], (tx) => void tx.objectStore(store).put(row));

async function fill(to: IDBDatabase) {
  await save(to, { hold: { top: "D", front: "F" } });
  const first = await add(to, typed(AB, Aa));
  const second = await add(to, typed(AB, AA_BRACKET));
  await setMainAlgorithm(to, second.id);
  await add(to, fromCube(AB, Aa, Aa));
  await add(to, fromCube(BA, Ab));
  const session = await startSession(to, newSession());
  await addAttempt(to, { ...newAttempt(session.id), algorithmId: first.id, recovered: true, recoveredFrom: 2 });
  await addAttempt(to, { ...newAttempt(session.id), algorithmId: second.id, hinted: true, outcome: "incorrect", done: BA });
  await addAttempt(to, { ...newAttempt(session.id), outcome: "invalid", invalidReason: "moves-missing", done: null, executionMs: null });
  await addSolve(to, newSolve());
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
    expect(summary.added).toEqual({ algorithms: 4, sessions: 1, attempts: 3, solves: 1 });
    expect(await json(other)).toBe(file);
  });

  test("a backup of version 1, from before there were solves, still loads", async () => {
    await fill(db);
    const { solves, ...old } = JSON.parse(await json(db)) as TrainingFile;
    expect(solves).toHaveLength(1);
    const other = await open("two");
    await addSolve(other, newSolve());
    const file = read(JSON.stringify({ ...old, version: 1 }));
    expect((await importTraining(other, file, "merge")).added).toEqual({ algorithms: 4, sessions: 1, attempts: 3, solves: 0 });
    // The solve that was here stays.
    expect(JSON.parse(await json(other)).solves).toHaveLength(1);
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
      if (mode === "merge") expect(again.added).toEqual({ algorithms: 0, sessions: 0, attempts: 0, solves: 0 });
    }
    expect(await json(other)).toBe(await json(db));
  });

  test("merge keeps what is here", async () => {
    await fill(db);
    const training = read(await json(db));
    const other = await open("two");
    const mine = await add(other, typed(AB, Aa));
    await save(other, { hold: { top: "F", front: "U" } });
    const summary = await importTraining(other, training, "merge");
    expect(summary).toMatchObject({ added: { algorithms: 3 }, unchanged: { algorithms: 1 }, mainsKept: [AB], settingsKept: ["hold"], settingsRepaired: [] });
    expect((await readSettings(other)).settings.hold).toEqual({ top: "F", front: "U" });
    const algorithms = await listAlgorithms(other, AB);
    expect(algorithms.filter(({ isMain }) => isMain)).toEqual([mine]);
    expect(algorithms).toHaveLength(3);
  });

  test.each(["merge", "replace"] as const)("a preview of a %s says what it will do, and changes nothing", async (mode) => {
    await fill(db);
    const training = read(await json(db));
    const other = await open("two");
    await add(other, typed(AB, Aa));
    await save(other, { hold: { top: "F", front: "U" } });
    const before = await json(other);
    const preview = await previewImport(other, training, mode);
    expect(await json(other)).toBe(before);
    expect(preview.added.algorithms).toBe(mode === "merge" ? 3 : 4);
    expect(await importTraining(other, training, mode)).toEqual(preview);
  });

  test("a preview passes on what would go wrong", async () => {
    await fill(db);
    const training = read(await json(db));
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("made up", "QuotaExceededError");
    });
    await expect(previewImport(await open("two"), training, "merge")).rejects.toMatchObject({ code: "full" });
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
    await putRaw(db, "attempts", { id: "damaged", deviceName: "GAN12ui_1122" });
    const { json: file, problems } = await exportTraining(db, cube);
    expect(problems).toHaveLength(1);
    expect(file).not.toContain("GAN12ui");
    expect(read(file).attempts).toHaveLength(3);
  });

  test("damaged settings are reported, and are not exported as chosen", async () => {
    await save(db, { edgeBuffer: "DF" });
    await putRaw(db, "settings", { key: "hold", value: 1 });
    const { json: file, problems } = await exportTraining(db, cube);
    expect(problems).toEqual(["hold is not an object."]);
    expect(read(file)).toMatchObject({ settings: { hold: DEFAULT_SETTINGS.hold }, settingsChosen: ["edgeBuffer"] });
  });

  test("the order in which letters were saved does not change the file", async () => {
    const lettering = { ...DEFAULT_SCHEME, corner: { ...DEFAULT_SCHEME.corner, UBL: "é" } };
    const reversed = (letters: object) => Object.fromEntries(Object.entries(letters).reverse()) as Record<string, string>;
    const other = await open("two");
    await save(db, { lettering });
    await save(other, { lettering: { corner: reversed(lettering.corner), edge: reversed(lettering.edge) } });
    expect(await json(other)).toBe(await json(db));
  });
});

describe("settings nobody chose", () => {
  test("are not saved by a merge, so they never beat a real choice", async () => {
    const phone = await open("phone");
    const untouched = await json(phone);
    expect(JSON.parse(untouched)).toMatchObject({ settings: DEFAULT_SETTINGS, settingsChosen: [] });
    await importTraining(db, read(untouched), "merge");
    expect((await readSettings(db)).saved).toEqual([]);

    await save(phone, { hold: { top: "D", front: "F" }, cornerBuffer: "UBL" });
    const summary = await importTraining(db, read(await json(phone)), "merge");
    expect(summary.settingsKept).toEqual([]);
    expect(await readSettings(db)).toMatchObject({
      settings: { ...DEFAULT_SETTINGS, hold: { top: "D", front: "F" }, cornerBuffer: "UBL" },
      saved: ["cornerBuffer", "hold"],
    });
    // Nor does the untouched copy count as a conflict afterwards.
    expect((await importTraining(db, read(untouched), "merge")).settingsKept).toEqual([]);
    expect((await readSettings(db)).saved).toEqual(["cornerBuffer", "hold"]);
  });

  test("are ignored even if the file's defaults differ from ours", async () => {
    const file = JSON.parse(await json(db)) as TrainingFile;
    file.settings.edgeBuffer = "DF";
    for (const mode of ["merge", "replace"] as const) {
      await importTraining(db, read(JSON.stringify(file)), mode);
      expect(await readSettings(db)).toMatchObject({ settings: DEFAULT_SETTINGS, saved: [] });
    }
  });

  test("a choice that equals the default is still a choice", async () => {
    await save(db, { hold: DEFAULT_SETTINGS.hold });
    const other = await open("two");
    await save(other, { hold: { top: "D", front: "F" } });
    expect((await importTraining(other, read(await json(db)), "merge")).settingsKept).toEqual(["hold"]);
    await importTraining(other, read(await json(db)), "replace");
    expect(await readSettings(other)).toMatchObject({ settings: DEFAULT_SETTINGS, saved: ["hold"] });
  });
});

describe("replace leaves nothing old", () => {
  /** Another device's data, with nothing in common with `fill`. */
  async function fillOther(to: IDBDatabase) {
    await save(to, { edgeBuffer: "DF", cornerBuffer: "UBL", hold: { top: "F", front: "U" } });
    await save(to, { lettering: { ...DEFAULT_SCHEME, corner: { ...DEFAULT_SCHEME.corner, UBL: "é" } } });
    await add(to, typed(BA, Ab));
    await addAttempt(to, newAttempt((await startSession(to, newSession())).id));
    await addSolve(to, newSolve());
  }

  test("of any kind, when the backup has other data", async () => {
    await fill(db);
    const backup = await json(db);
    const other = await open("two");
    await fillOther(other);
    const old = JSON.parse(await json(other)) as TrainingFile;
    await importTraining(other, read(backup), "replace");
    expect(await json(other)).toBe(backup);
    // The same again without the export, which could hide something.
    const rows = await transact(other, "readonly", STORES, (tx) =>
      Promise.all(STORES.map((name) => done<object[]>(tx.objectStore(name).getAll()))),
    );
    // The hold, and the note that the built-in algorithms are not to be put in.
    expect(rows.map((each) => each.length)).toEqual([2, 4, 1, 3, 1]);
    for (const { id } of [...old.algorithms, ...old.sessions, ...old.attempts, ...old.solves]) expect(JSON.stringify(rows)).not.toContain(id);
  });

  test.each(STORES)("%s: an empty backup empties it", async (name) => {
    const backup = await json(await open("empty"));
    await fillOther(db);
    const count = () => transact(db, "readonly", [name], (tx) => done(tx.objectStore(name).count()));
    expect(await count()).toBeGreaterThan(0);
    await importTraining(db, read(backup), "replace");
    // The note that the built-in algorithms are not to be put in stays.
    expect(await count()).toBe(name === "settings" ? 1 : 0);
  });

  test("not even damaged records", async () => {
    await putRaw(db, "settings", { key: "hold", value: 1 });
    await putRaw(db, "sessions", { id: "damaged" });
    const summary = await importTraining(db, read(await json(await open("empty"))), "replace");
    expect(summary.settingsRepaired).toEqual([]);
    expect((await exportTraining(db, cube)).problems).toEqual([]);
  });
});

describe("merge reports what it did", () => {
  test("to a damaged setting, but only if the file has a chosen one", async () => {
    await putRaw(db, "settings", { key: "hold", value: 1 });
    const other = await open("two");
    expect((await importTraining(db, read(await json(other)), "merge")).settingsRepaired).toEqual([]);
    expect((await readSettings(db)).damaged).toEqual(["hold"]);
    await save(other, { hold: { top: "D", front: "F" }, edgeBuffer: "DF" });
    const summary = await importTraining(db, read(await json(other)), "merge");
    expect(summary).toMatchObject({ settingsRepaired: ["hold"], settingsKept: [] });
    expect(await readSettings(db)).toMatchObject({ settings: { hold: { top: "D", front: "F" } }, damaged: [] });
  });

  test("to a session that has ended since", async () => {
    const { id } = await startSession(db, newSession());
    const running = read(await json(db));
    const other = await open("two");
    await importTraining(other, running, "merge");
    const ended = await endSession(db, id, "2026-01-31T10:00:00.000Z");
    const summary = await importTraining(other, read(await json(db)), "merge");
    expect(summary).toMatchObject({ sessionsEnded: 1, added: { sessions: 0 }, unchanged: { sessions: 0 }, kept: { sessions: 0 } });
    expect(await listSessions(other)).toEqual([ended]);
    // An older copy does not take the end away again, and another end does not replace it.
    expect(await importTraining(other, running, "merge")).toMatchObject({ sessionsEnded: 0, kept: { sessions: 1 } });
    await endSession(db, id, "2026-01-31T11:00:00.000Z");
    expect(await importTraining(other, read(await json(db)), "merge")).toMatchObject({ sessionsEnded: 0, kept: { sessions: 1 } });
    expect(await listSessions(other)).toEqual([ended]);
  });

  test("but a session that differs in more than its end is left alone", async () => {
    const session = await startSession(db, newSession());
    const file = JSON.parse(await json(db)) as TrainingFile;
    Object.assign(file.sessions[0], { endedAt: "2026-01-31T10:00:00.000Z", appVersion: "0.0.2" });
    expect(await importTraining(db, read(JSON.stringify(file)), "merge")).toMatchObject({ sessionsEnded: 0, kept: { sessions: 1 } });
    expect(await listSessions(db)).toEqual([session]);
  });

  test("to an attempt that differs, which is left as it is here", async () => {
    await fill(db);
    const before = await json(db);
    const file = JSON.parse(before) as TrainingFile;
    Object.assign(file.attempts[0], { recallMs: 1 });
    const summary = await importTraining(db, read(JSON.stringify(file)), "merge");
    expect(summary).toMatchObject({ added: { attempts: 0 }, unchanged: { attempts: 2 }, kept: { attempts: 1 } });
    expect(await json(db)).toBe(before);
  });

  test("when the file's main algorithm is here but is not the main one", async () => {
    // Here the main one was deleted, so the case has none.
    const gone = await add(db, typed(AB, AA_BRACKET));
    const mine = await add(db, typed(AB, Aa));
    await deleteAlgorithm(db, gone.id);
    const other = await open("two");
    await add(other, typed(AB, Aa));
    const training = read(await json(other));
    const summary = await importTraining(db, training, "merge");
    expect(summary).toMatchObject({ kept: { algorithms: 1 }, unchanged: { algorithms: 0 }, added: { algorithms: 0 }, mainsKept: [AB] });
    expect(await listAlgorithms(db)).toEqual([mine]);
    // Once it is the main one here too, there is nothing to report.
    await setMainAlgorithm(db, mine.id);
    expect(await importTraining(db, training, "merge")).toMatchObject({ kept: { algorithms: 0 }, unchanged: { algorithms: 1 }, mainsKept: [] });
  });
});

describe("the algorithm of an imported attempt", () => {
  test("is the copy here, if the same one has another id", async () => {
    const theirs = await add(db, typed(AB, Aa));
    const { id: sessionId } = await startSession(db, newSession());
    await addAttempt(db, { ...newAttempt(sessionId), algorithmId: theirs.id });
    const training = read(await json(db));
    const other = await open("two");
    await add(other, fromCube(AB, Aa, Aa));
    // The recording here has this text too, so nothing is added.
    await importTraining(other, training, "merge");
    const [recorded, ...more] = await listAlgorithms(other, AB);
    expect(more).toEqual([]);
    expect((await listAttempts(other)).map(({ algorithmId }) => algorithmId)).toEqual([recorded.id]);

    // A second merge finds nothing new, and going back the other way changes nothing.
    expect(await importTraining(other, training, "merge")).toMatchObject({ added: { attempts: 0 }, unchanged: { attempts: 1 } });
    const before = await json(db);
    expect(await importTraining(db, read(await json(other)), "merge")).toMatchObject({ added: { attempts: 0 } });
    expect((JSON.parse(await json(db)) as TrainingFile).attempts).toEqual((JSON.parse(before) as TrainingFile).attempts);
  });

  test("is the typed copy rather than a recording with the same text", async () => {
    const theirs = await add(db, typed(AB, Aa));
    const { id: sessionId } = await startSession(db, newSession());
    await addAttempt(db, { ...newAttempt(sessionId), algorithmId: theirs.id });
    // Ids decide the order in which they are read, so try both.
    for (const [i, ids] of [["1", "2"], ["2", "1"]].entries()) {
      const other = await open(`order ${i}`);
      const uuid = vi.spyOn(crypto, "randomUUID");
      for (const digit of ids) uuid.mockReturnValueOnce(`${digit.repeat(8)}-1111-4111-8111-111111111111`);
      const mine = await add(other, typed(AB, Aa));
      await add(other, fromCube(AB, Aa, Aa));
      await importTraining(other, read(await json(db)), "merge");
      expect((await listAttempts(other))[0].algorithmId).toBe(mine.id);
    }
  });

  test("keeps its id if it was deleted, or is new here", async () => {
    await fill(db);
    const first = (await listAlgorithms(db, AB)).find(({ text }) => text === Aa)!;
    await deleteAlgorithm(db, first.id);
    const before = (await listAttempts(db)).map(({ id, algorithmId }) => [id, algorithmId]).sort();
    const other = await open("two");
    await importTraining(other, read(await json(db)), "merge");
    expect((await listAttempts(other)).map(({ id, algorithmId }) => [id, algorithmId]).sort()).toEqual(before);
  });

  test("is found again if the copy here was deleted and the file brings its own", async () => {
    const other = await open("two");
    const mine = await add(db, typed(AB, Aa));
    const theirs = await add(other, typed(AB, Aa));
    const { id } = await startSession(other, newSession());
    await addAttempt(other, { ...newAttempt(id), algorithmId: theirs.id });
    await addAttempt(other, { ...newAttempt(id), algorithmId: theirs.id, recallMs: 5 });
    const training = read(await json(other));
    await importTraining(db, training, "merge");
    expect((await listAttempts(db)).map(({ algorithmId }) => algorithmId)).toEqual([mine.id, mine.id]);
    // An attempt that differs in anything else stays as it is.
    await putRaw(db, "attempts", { ...(await listAttempts(db)).find(({ recallMs }) => recallMs === 5)!, recallMs: 6 });
    await deleteAlgorithm(db, mine.id);
    expect(await importTraining(db, training, "merge")).toMatchObject({ attemptsRelinked: 1, unchanged: { attempts: 0 }, kept: { attempts: 1 } });
    const now = new Map((await listAttempts(db)).map(({ recallMs, algorithmId }) => [recallMs, algorithmId]));
    expect(now).toEqual(new Map([[812.5, theirs.id], [6, mine.id]]));
    expect(await importTraining(db, training, "merge")).toMatchObject({ attemptsRelinked: 0, unchanged: { attempts: 1 } });
  });

  test("cannot be one here for another case", async () => {
    const here = await add(db, typed(BA, Ab));
    const other = await open("two");
    const { id } = await startSession(other, newSession());
    await addAttempt(other, { ...newAttempt(id), algorithmId: here.id });
    const before = await json(db);
    await expect(importTraining(db, read(await json(other)), "merge")).rejects.toMatchObject({
      code: "invalid", message: expect.stringContaining("another case"),
    });
    expect(await json(db)).toBe(before);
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
    ["not an object", () => "null", /not a backup/],
    ["another format", () => changed((f) => Object.assign(f, { format: "smart-cube-capture" })), /not a backup/],
    ["an unknown version", () => changed((f) => Object.assign(f, { version: 3 })), /only read version 2 or older/],
    ["a missing part", () => changed((f) => Reflect.deleteProperty(f, "attempts")), /no "attempts"/],
    ["a wrong type", () => changed((f) => Object.assign(f.attempts[1], { recallMs: "812" })), /attempts\[1\]\.recallMs is not a number/],
    ["a list that is not one", () => changed((f) => Object.assign(f, { sessions: {} })), /sessions is not a list/],
    ["an unknown field", () => changed((f) => Object.assign(f.sessions[0], { deviceName: "GAN12ui_1122" })), /does not know/],
    ["a bad setting", () => changed((f) => (f.settings.hold.front = "D")), /settings\.hold/],
    ["an unknown setting chosen", () => changed((f) => f.settingsChosen.push("buffers" as never)), /settingsChosen\[1\] is not one of/],
    ["a setting chosen twice", () => changed((f) => f.settingsChosen.push("hold")), /same setting twice/],
    ["two main algorithms", () => changed((f) => f.algorithms.filter((a) => a.case === AB).forEach((a) => (a.isMain = true))), /second main/],
    ["an algorithm that does not do its case", () => changed((f) => (f.algorithms.find((a) => a.source === "typed")!.text = Ab)), /not UFR>UBL>UBR/],
    ["turns that do not do the case", () => changed((f) => (f.algorithms.find((a) => a.faceTurns)!.hold = { top: "U", front: "F" })), /faceTurns do/],
    ["an unknown session", () => changed((f) => (f.attempts[0].sessionId = id)), /unknown session/],
    ["an algorithm for another case", () => changed((f) => (f.attempts[0].algorithmId = f.algorithms.find((a) => a.case === BA)!.id)), /another case/],
    ["a repeated id", () => changed((f) => (f.attempts[0].id = f.attempts[1].id)), /same id/],
    ["a repeated algorithm", () => changed((f) => f.algorithms.push({ ...f.algorithms.find((a) => a.source === "typed")!, id, isMain: false })), /second copy/],
  ])("%s", async (_, file, why) => {
    const result = readTrainingFile(cube, file());
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.problems[0]).toMatch(why);
    expect(await json(db)).toBe(good);
  });

  test("very many problems", () => {
    const result = readTrainingFile(cube, changed((f) => Object.assign(f, { attempts: Array(200_000).fill(0) })));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems).toHaveLength(200_000);
  });

  test("a file that is too big, without reading it", async () => {
    const parse = vi.spyOn(JSON, "parse");
    expect(readTrainingFile(cube, " ".repeat(MAX_FILE_LENGTH + 1))).toEqual({ ok: false, problems: [expect.stringContaining("too big")] });
    expect(parse).not.toHaveBeenCalled();
    vi.spyOn(JSON, "stringify").mockReturnValueOnce(" ".repeat(MAX_FILE_LENGTH + 1));
    expect((await exportTraining(await open("empty"), cube)).problems).toEqual([expect.stringContaining("so much saved data")]);
  });

  test("but a byte order mark, and choices in another order, are fine", async () => {
    await save(db, { edgeBuffer: "DF" });
    const file = JSON.parse(await json(db)) as TrainingFile;
    expect(file.settingsChosen).toEqual(["edgeBuffer", "hold"]);
    file.settingsChosen.reverse();
    expect(read(`\uFEFF${JSON.stringify(file)}`).settingsChosen).toEqual(["edgeBuffer", "hold"]);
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

  const csvOf = async (from: IDBDatabase) => {
    const { csv, problems } = await exportAttemptsCsv(from);
    expect(problems).toEqual([]);
    return csv;
  };

  test("has the letters, and agrees with the attempts", async () => {
    await fill(db);
    const rows = rowsOf(await csvOf(db));
    const attempts = await listAttempts(db);
    expect(rows).toHaveLength(3);
    rows.forEach((row, i) => {
      expect(row).toMatchObject({ id: attempts[i].id, pair: "AB", moves: "R U' L L", moveMs: "0 null 180 240", recallMs: "812.5", orientationTop: "U" });
    });
    rows.forEach((row, i) => {
      const { algorithmId, endedAt, hinted, invalidReason, recovered, recoveredFrom } = attempts[i];
      expect(row).toMatchObject({
        invalidReason: invalidReason ?? "", algorithmId: algorithmId ?? "", endedAt, hinted: String(hinted), recovered: String(recovered), recoveredFrom: String(recoveredFrom ?? ""), damage: "",
      });
    });
    expect(rows.map(({ recoveredFrom }) => recoveredFrom).sort()).toEqual(["", "", "2"]);
    expect(rows.map(({ invalidReason }) => invalidReason).sort()).toEqual(["", "", "moves-missing"]);
    expect(rows.map(({ donePair }) => donePair).sort()).toEqual(["", "AB", "BA"]);
  });

  test("has the prompt's number, the turns left out and the number of cases", async () => {
    const { id } = await startSession(db, { ...newSession(), caseCount: 7 });
    await addAttempt(db, { ...newAttempt(id), number: 12, leadIn: ["U", "U'"] });
    await addAttempt(db, { ...newAttempt(id), number: 13, promptedAt: "2026-01-31T09:31:00.000Z" });
    expect(rowsOf(await csvOf(db)).map(({ number, leadIn, caseCount }) => [number, leadIn, caseCount])).toEqual([["12", "U U'", "7"], ["13", "", "7"]]);
  });

  test("is oldest first", async () => {
    const { id } = await startSession(db, newSession());
    const times = Array.from({ length: 10 }, (_, i) => `2026-01-31T09:3${9 - i}:00.000Z`);
    for (const promptedAt of times) await addAttempt(db, { ...newAttempt(id), promptedAt });
    expect(rowsOf(await csvOf(db)).map(({ promptedAt }) => promptedAt)).toEqual([...times].reverse());
  });

  test("still has good attempts whose session is damaged or missing, and says so", async () => {
    const [good, damaged, missing] = [await startSession(db, newSession()), await startSession(db, newSession()), await startSession(db, newSession())];
    for (const { id } of [good, damaged, missing]) await addAttempt(db, newAttempt(id));
    await putRaw(db, "sessions", { id: damaged.id });
    await transact(db, "readwrite", ["sessions"], (tx) => void tx.objectStore("sessions").delete(missing.id));

    const { csv, problems } = await exportAttemptsCsv(db);
    const row = (sessionId: string) => rowsOf(csv).find((each) => each.sessionId === sessionId);
    expect(row(good.id)).toMatchObject({ cube: "simulated", orientationTop: "U", damage: "" });
    expect(row(damaged.id)).toMatchObject({ moves: "R U' L L", cube: "", orientationTop: "", orientationFront: "", damage: "session-damaged" });
    expect(row(missing.id)).toMatchObject({ moves: "R U' L L", cube: "", caseCount: "", damage: "session-missing" });
    expect(problems).toEqual([expect.stringMatching(/^sessions\[\d\] has no "mode"/), "Attempts whose session is missing: 1."]);

    const whole = await exportTraining(db, cube);
    expect(read(whole.json).attempts).toHaveLength(1);
    expect(whole.problems.at(-1)).toMatch(/session is damaged or missing: 2\. The CSV export has them/);
  });

  test("says when letters or attempts are damaged", async () => {
    const { id } = await startSession(db, newSession());
    await addAttempt(db, newAttempt(id));
    const { promptedAt: _, ...undated } = newAttempt(id);
    await putRaw(db, "attempts", { ...undated, id: crypto.randomUUID() });
    await putRaw(db, "settings", { key: "lettering", value: 1 });
    const { csv, problems } = await exportAttemptsCsv(db);
    expect(rowsOf(csv)).toEqual([expect.objectContaining({ pair: "AB", damage: "lettering-damaged" })]);
    expect(problems).toEqual(["lettering is not an object.", expect.stringMatching(/^attempts\[\d\] has no "promptedAt"/)]);
  });

  test("letters that start a formula are made safe, and can be read back", async () => {
    await fill(db);
    for (const letter of ["=", "+", "-", "@", "'", "\uFF1D"]) {
      const lettering = { ...DEFAULT_SCHEME, corner: { ...DEFAULT_SCHEME.corner, UBL: letter } };
      expect(await save(db, { lettering })).toMatchObject({ ok: true });
      const csv = await csvOf(db);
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
