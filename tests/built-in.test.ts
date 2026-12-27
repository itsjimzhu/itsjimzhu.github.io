// The algorithms that come with the app: that each is right, and that nothing of the user's is ever changed by them.
import { IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { legalPairs } from "../src/algs/pairs";
import { checkSheet } from "../src/algs/sheet";
import { loadCube, type KPuzzle } from "../src/cube/state";
import { addAlgorithm, deleteAlgorithm, editAlgorithm, listAlgorithms, setMainAlgorithm } from "../src/storage/algorithms";
import {
  BUILT_IN_BUFFERS, NOT_LOADED, addBuiltIn, declineBuiltIn, firstUse, isOffered, loadBuiltIn, possible, putBackBuiltIn, removeBuiltIn, type BuiltIn,
} from "../src/storage/builtIn";
import * as sheets from "../src/storage/built-in/sheets";
import { caseOf } from "../src/storage/cases";
import { checkAlgorithm } from "../src/storage/check";
import { addAttempt, listAttempts, startSession } from "../src/storage/history";
import { DEFAULT_SETTINGS, readSettings, saveSettings } from "../src/storage/settings";
import { exportTraining, importTraining, previewImport, readTrainingFile } from "../src/storage/transfer";
import type { Algorithm } from "../src/storage/types";
import { AB, Aa, defaultLettering, freshBrowser, newAttempt, newSession, open, typed } from "./storage-helpers";

let cube: KPuzzle;
let set: BuiltIn[];
let db: IDBDatabase;
beforeAll(async () => {
  cube = await loadCube();
  set = await loadBuiltIn();
});
beforeEach(async () => {
  freshBrowser();
  db = await open("one");
});
afterEach(() => void vi.restoreAllMocks());

const NOTHING = { putIn: 0, problem: null };
const inSet = (name: string) => set.find((each) => each.case === name)!.text;
const list = async (from = db) => (await listAlgorithms(from)).sort((a, b) => (a.id < b.id ? -1 : 1));
const forCase = async (name: string, from = db) => (await listAlgorithms(from, name)).map(({ text, isMain, source }) => ({ text, isMain, source }));
const add = async (text = Aa, name = AB, to = db): Promise<Algorithm> => {
  const result = await addAlgorithm(to, cube, typed(name, text));
  if (!result.ok) throw new Error(result.message);
  return result.value;
};
/** A later start of the app, perhaps after an update: what is known about an open database is gone. */
const restart = async () => {
  db.close();
  db = await open("one");
  return firstUse(db);
};
const backup = async (from: IDBDatabase) => {
  const { json, problems } = await exportTraining(from, cube);
  expect(problems).toEqual([]);
  const read = readTrainingFile(cube, json);
  if (!read.ok) throw new Error(read.problems.join());
  return read.training;
};

describe("the set", () => {
  test.each([["corner", 378], ["edge", 440]] as const)("%s: %i, one right algorithm for every pair, and nothing else", (kind, count) => {
    const buffer = BUILT_IN_BUFFERS[kind];
    const result = checkSheet(cube, sheets[kind], { buffer, lettering: defaultLettering() });
    if (!result.ok) throw new Error(result.message);
    const { cells, headingProblems } = result.report;
    expect(headingProblems).toEqual([]);
    const filled = cells.filter(({ text }) => text);
    expect(filled.filter(({ result: { status }, endsTurned }) => status !== "right" || endsTurned)).toEqual([]);
    expect(filled).toHaveLength(count);
    expect(set.filter((each) => each.kind === kind).map((each) => each.case).sort()).toEqual(legalPairs(buffer).map(caseOf).sort());
  });

  test("HU is blank, because H and U are on one corner", () => {
    expect(set.some((each) => each.case === "UFR>FDL>DFL")).toBe(false);
    expect(legalPairs("UFR").map(caseOf)).not.toContain("UFR>FDL>DFL");
  });

  test("each is saved exactly as the app's own check gives it", async () => {
    await firstUse(db);
    const saved = await listAlgorithms(db);
    expect(saved.map((each) => checkAlgorithm(cube, each, each.case))).toEqual(saved);
    expect(new Map(saved.map((each) => [each.case, each.text]))).toEqual(new Map(set.map((each) => [each.case, each.text])));
  });
});

describe("the first use", () => {
  test("empty: all are put in, each the main one, and marked as built-in", async () => {
    expect(await firstUse(db)).toEqual({ putIn: 818, problem: null });
    const saved = await list();
    expect(saved).toHaveLength(818);
    expect(saved.every(({ source, isMain }) => source === "built-in" && isMain)).toBe(true);
    // Every page of this visit can say so.
    expect(await firstUse(db)).toEqual({ putIn: 818, problem: null });
    expect((await readSettings(db)).saved).toEqual([]);
  });

  test("a second start does nothing", async () => {
    await firstUse(db);
    const before = await list();
    expect(await restart()).toEqual(NOTHING);
    expect(await list()).toEqual(before);
  });

  test("two tabs at the same moment: once", async () => {
    const other = await open("one");
    const both = await Promise.all([firstUse(db), firstUse(other), firstUse(db)]);
    expect(both.map(({ putIn }) => putIn).sort()).toEqual([0, 818, 818]);
    expect(await list()).toHaveLength(818);
  });

  test("with some algorithms: nothing is added, and they are offered until he answers", async () => {
    await add();
    const before = await list();
    const load = vi.fn(loadBuiltIn);
    expect(await firstUse(db, load)).toEqual(NOTHING);
    expect(load).not.toHaveBeenCalled();
    expect(await list()).toEqual(before);
    expect(await isOffered(db)).toBe(true);
    // Also if he deletes his own afterwards.
    await deleteAlgorithm(db, before[0].id);
    expect(await restart()).toEqual(NOTHING);
    expect(await list()).toEqual([]);
    await declineBuiltIn(db);
    expect(await isOffered(db)).toBe(false);
  });

  test("with only attempts, he had deleted his algorithms: nothing is added", async () => {
    await addAttempt(db, newAttempt((await startSession(db, newSession())).id));
    expect(await firstUse(db)).toEqual(NOTHING);
    expect(await list()).toEqual([]);
    expect(await isOffered(db)).toBe(true);
  });

  test("what he edited and deleted stays so, also when the app has other algorithms later", async () => {
    await firstUse(db);
    const [edited] = await listAlgorithms(db, AB);
    expect((await editAlgorithm(db, cube, edited, Aa)).ok).toBe(true);
    const [deleted] = await listAlgorithms(db, set[5].case);
    await deleteAlgorithm(db, deleted.id);
    const before = await list();
    db.close();
    db = await open("one");
    const later = set.map((each) => ({ ...each, text: "R" }));
    expect(await firstUse(db, async () => later)).toEqual(NOTHING);
    expect(await list()).toEqual(before);
    expect(await forCase(AB)).toEqual([{ text: Aa, isMain: true, source: "typed" }]);
    expect(await forCase(set[5].case)).toEqual([]);
  });

  test("deleted one by one until none is left: they stay away", async () => {
    await firstUse(db);
    for (const { id } of await listAlgorithms(db)) await deleteAlgorithm(db, id);
    expect(await restart()).toEqual(NOTHING);
    expect(await list()).toEqual([]);
  });

  test("the disk is full in the middle: nothing is put in, it says so, and the next time it works", async () => {
    const { put } = IDBObjectStore.prototype;
    let puts = 0;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (++puts > 400) throw new DOMException("made up", "QuotaExceededError");
      return put.apply(this, args);
    });
    expect(await firstUse(db)).toEqual({ putIn: 0, problem: expect.stringContaining("no space left") });
    expect(puts).toBe(401);
    expect(await list()).toEqual([]);
    spy.mockRestore();
    expect(await firstUse(db)).toEqual({ putIn: 818, problem: null });
    expect(await list()).toHaveLength(818);
  });

  test("they cannot be loaded: it says so, and the next time it works", async () => {
    expect(await firstUse(db, () => Promise.reject(new TypeError("made up")))).toEqual({ putIn: 0, problem: NOT_LOADED });
    expect((await firstUse(db)).putIn).toBe(818);
  });

  test("another corner buffer: only the edges. Two other buffers: nothing, until one is changed back", async () => {
    await saveSettings(db, { cornerBuffer: "UBL", edgeBuffer: "DF" }, DEFAULT_SETTINGS);
    const load = vi.fn(loadBuiltIn);
    expect(await firstUse(db, load)).toEqual(NOTHING);
    expect(load).not.toHaveBeenCalled();
    await saveSettings(db, { edgeBuffer: "UF" }, (await readSettings(db)).settings);
    expect(await firstUse(db)).toEqual({ putIn: 440, problem: null });
    expect((await list()).every((each) => each.case.startsWith("UF>"))).toBe(true);
  });

  test("other letters make no difference", async () => {
    const { lettering } = DEFAULT_SETTINGS;
    const corner = { ...lettering.corner, UBL: lettering.corner.UBR, UBR: lettering.corner.UBL };
    await saveSettings(db, { lettering: { ...lettering, corner } }, DEFAULT_SETTINGS);
    expect((await firstUse(db)).putIn).toBe(818);
    expect((await forCase(AB))[0].text).toBe(inSet(AB));
  });
});

describe("with a backup", () => {
  /** His other device: one edited, one deleted, one of his own beside, and another main one. */
  async function his() {
    const from = await open("his");
    await firstUse(from);
    const [edited] = await listAlgorithms(from, AB);
    await editAlgorithm(from, cube, edited, Aa);
    await deleteAlgorithm(from, (await listAlgorithms(from, set[5].case))[0].id);
    const [other] = await listAlgorithms(from, set[7].case);
    await setMainAlgorithm(from, (await add(`U U' ${other.text}`, other.case, from)).id);
    return from;
  }

  test.each(["merge", "replace"] as const)("%s on a new device gives exactly his list, also after another start", async (mode) => {
    const from = await his();
    await firstUse(db);
    const training = await backup(from);
    const preview = await previewImport(db, training, mode);
    expect(preview).toMatchObject({ builtInReplaced: mode === "merge" ? 818 : 0, mainsKept: [], added: { algorithms: 818 } });
    expect(await importTraining(db, training, mode)).toEqual(preview);
    expect(await list()).toEqual(await list(from));
    expect(await restart()).toEqual(NOTHING);
    expect(await list()).toEqual(await list(from));
  });

  test("restored before the built-in ones were ever put in: they stay out", async () => {
    await importTraining(db, await backup(await his()), "merge");
    expect(await firstUse(db)).toEqual(NOTHING);
    expect(await forCase(set[5].case)).toEqual([]);
  });

  test("replaced by an empty one: the list stays empty", async () => {
    const from = await open("his");
    await firstUse(from);
    await removeBuiltIn(from);
    await firstUse(db);
    await importTraining(db, await backup(from), "replace");
    expect(await restart()).toEqual(NOTHING);
    expect(await list()).toEqual([]);
  });

  test("merged with one without algorithms: the built-in ones stay", async () => {
    await firstUse(db);
    expect((await importTraining(db, await backup(await open("nothing")), "merge")).builtInReplaced).toBe(0);
    expect(await list()).toHaveLength(818);
  });

  test("with one of his own here too, merging takes nothing out", async () => {
    await firstUse(db);
    await add();
    const before = await list();
    const summary = await importTraining(db, await backup(await his()), "merge");
    expect(summary.builtInReplaced).toBe(0);
    const after = await list();
    for (const each of before) expect(after).toContainEqual(each);
  });

  test("attempts made here point to the same algorithm in the file, and the rest stay as they are", async () => {
    await firstUse(db);
    const session = await startSession(db, newSession());
    const attempt = async (name: string) => {
      const [{ id }] = await listAlgorithms(db, name);
      return addAttempt(db, { ...newAttempt(session.id), case: name, done: name, algorithmId: id });
    };
    await attempt(set[9].case);
    await attempt(AB);
    const from = await his();
    const old = await listAttempts(db);
    const summary = await importTraining(db, await backup(from), "merge");
    expect(summary.attemptsRelinked).toBe(0);
    const now = await listAttempts(db);
    const [same] = await listAlgorithms(from, set[9].case);
    expect(now.find((each) => each.case === set[9].case)!.algorithmId).toBe(same.id);
    expect(now.find((each) => each.case === AB)).toEqual(old.find((each) => each.case === AB));
    expect((await exportTraining(db, cube)).problems).toEqual([]);
  });
});

describe("when he asks for it", () => {
  test("fills only pairs without one, and beside his own only if he wants that", async () => {
    await add();
    expect(possible(set, await list())).toMatchObject({ fill: { length: 817 }, beside: { length: 1 } });
    expect(await addBuiltIn(db, set, "fill")).toBe(817);
    expect(await forCase(AB)).toEqual([{ text: Aa, isMain: true, source: "typed" }]);
    expect(await addBuiltIn(db, set, "fill")).toBe(0);
    expect(await addBuiltIn(db, set, "beside")).toBe(1);
    expect(await forCase(AB)).toEqual(expect.arrayContaining([{ text: Aa, isMain: true, source: "typed" }, { text: inSet(AB), isMain: false, source: "built-in" }]));
    expect(await addBuiltIn(db, set, "beside")).toBe(0);
    expect(await isOffered(db)).toBe(false);
  });

  test("beside others without a main one, it does not become that", async () => {
    const first = await add();
    await add(`U U' ${Aa}`);
    await deleteAlgorithm(db, first.id);
    await addBuiltIn(db, set, "beside");
    expect((await forCase(AB)).some(({ isMain }) => isMain)).toBe(false);
  });

  test("put back: the main one again, and the edited one stays beside it", async () => {
    await firstUse(db);
    const [edited] = await listAlgorithms(db, AB);
    await editAlgorithm(db, cube, edited, Aa);
    const builtIn = set.find((each) => each.case === AB)!;
    for (let i = 0; i < 2; i++) {
      await putBackBuiltIn(db, builtIn);
      expect(await forCase(AB)).toHaveLength(2);
      expect(await forCase(AB)).toEqual(expect.arrayContaining([{ text: Aa, isMain: false, source: "typed" }, { text: builtIn.text, isMain: true, source: "built-in" }]));
    }
    for (const { id } of await listAlgorithms(db, AB)) await deleteAlgorithm(db, id);
    await putBackBuiltIn(db, builtIn);
    expect(await forCase(AB)).toEqual([{ text: builtIn.text, isMain: true, source: "built-in" }]);
  });

  test("removing the set leaves his own, each pair of them with a main one, and it does not come back", async () => {
    await firstUse(db);
    await add();
    await add(`U U' ${Aa}`);
    const [edited] = await listAlgorithms(db, set[5].case);
    await editAlgorithm(db, cube, edited, `U U' ${edited.text}`);
    expect(await removeBuiltIn(db)).toBe(817);
    expect(await forCase(AB)).toHaveLength(2);
    expect((await listAlgorithms(db, AB)).find(({ isMain }) => isMain)?.text).toBe(Aa);
    expect(await forCase(set[5].case)).toMatchObject([{ isMain: true, source: "typed" }]);
    expect(await list()).toHaveLength(3);
    expect(await restart()).toEqual(NOTHING);
    expect(await list()).toHaveLength(3);
  });
});
