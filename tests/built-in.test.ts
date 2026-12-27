// The algorithms that come with the app: that each is right, and that nothing of the user's is ever changed by them.
import { IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { legalPairs } from "../src/algs/pairs";
import { checkSheet } from "../src/algs/sheet";
import { loadCube, type KPuzzle } from "../src/cube/state";
import { addAlgorithm, deleteAlgorithm, editAlgorithm, listAlgorithms, setMainAlgorithm } from "../src/storage/algorithms";
import {
  BUILT_IN_BUFFERS, NOT_LOADED, addBuiltIn, countOlder, declineBuiltIn, firstUse, isOffered, loadBuiltIn, possible, putBackBuiltIn, removeBuiltIn, type BuiltIn,
} from "../src/storage/builtIn";
import * as sheets from "../src/storage/built-in/sheets";
import { caseOf } from "../src/storage/cases";
import { checkAlgorithm } from "../src/storage/check";
import { addAttempt, listAttempts, startSession } from "../src/storage/history";
import { DEFAULT_SETTINGS, readSettings, saveSettings } from "../src/storage/settings";
import { previewSheet, saveSheet, sheetItems } from "../src/storage/sheet";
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

  test("another tab saves one while they are loading: nothing is put in, and they are offered", async () => {
    const other = await open("one");
    const load = async () => {
      await add(Aa, AB, other);
      return set;
    };
    expect(await firstUse(db, load)).toEqual(NOTHING);
    expect(await forCase(AB)).toEqual([{ text: Aa, isMain: true, source: "typed" }]);
    expect(await list()).toHaveLength(1);
    expect(await isOffered(db)).toBe(true);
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

  test("merging says how many come in that were not here, which may have been deleted here, and how many go", async () => {
    await firstUse(db);
    const older = await backup(db);
    await deleteAlgorithm(db, (await listAlgorithms(db, AB))[0].id);
    const counts = async (training: Awaited<ReturnType<typeof backup>>) => {
      const { added, builtInReplaced, builtInNew, builtInGone } = await previewImport(db, training, "merge");
      return [added.algorithms, builtInReplaced, builtInNew, builtInGone];
    };
    expect(await counts(older)).toEqual([818, 817, 1, 0]);
    const small = await open("small");
    await add(Aa, AB, small);
    expect(await counts(await backup(small))).toEqual([1, 817, 1, 817]);
    // With one of his own here, nothing makes room, and the usual count says that one comes in.
    await add();
    expect(await counts(older)).toEqual([1, 0, 0, 0]);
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

describe("with his own sheet", () => {
  /** All that the clock says is the same moment, as it is for a whole sheet. */
  const stopClock = () => vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 0, 31));
  const preview = async (rows: string[][]) => {
    const csv = rows.map((row) => row.map((cell) => `"${cell}"`).join(",")).join("\n");
    const result = checkSheet(cube, csv, { buffer: "UFR", lettering: defaultLettering() });
    if (!result.ok) throw new Error(result.message);
    return previewSheet(db, cube, result.report);
  };
  /** One column for each text that a pair has. */
  const forPairs = (pairs: readonly BuiltIn[], ...texts: ((text: string) => string)[]) => {
    const [, first] = pairs[0].case.split(">");
    return [["UFR>x>y", ...texts.map(() => first)], ...pairs.map((each) => [each.case.split(">")[2], ...texts.map((to) => to(each.text))])];
  };
  const pairs = () => set.filter((each) => each.case.startsWith("UFR>UBL>"));
  const mainText = async (name: string) => (await listAlgorithms(db, name)).find(({ isMain }) => isMain)?.text;
  const first = (text: string) => `U U' ${text}`;
  const second = (text: string) => `D D' ${text}`;
  const third = (text: string) => `R R' ${text}`;

  test("removing the set makes the first in the sheet the main one, for every pair", async () => {
    stopClock();
    await firstUse(db);
    await saveSheet(db, sheetItems(await preview(forPairs(pairs(), first, second, third))));
    expect(await removeBuiltIn(db)).toBe(818);
    expect(pairs()).toHaveLength(18);
    for (const { case: name, text } of pairs()) expect(await mainText(name)).toBe(first(text));
  });

  test("one that he typed before the sheet comes first, also if the clock was put back since", async () => {
    await firstUse(db);
    const { case: name, text } = pairs()[0];
    await add(third(text), name);
    stopClock();
    await saveSheet(db, sheetItems(await preview(forPairs(pairs(), first, second))));
    await removeBuiltIn(db);
    expect(await mainText(name)).toBe(third(text));
    const times = (await listAlgorithms(db, name)).map(({ createdAt }) => createdAt);
    expect(new Set(times).size).toBe(3);
  });

  test("the same as built-in ones: they count as his, so they stay, with their id and as the main ones", async () => {
    await firstUse(db);
    const before = await list();
    const eight = set.filter(({ kind }) => kind === "corner").slice(0, 8);
    let csv = sheets.corner;
    for (const { text } of eight) csv = csv.replace(text, first(text));
    const result = checkSheet(cube, csv, { buffer: "UFR", lettering: defaultLettering() });
    if (!result.ok) throw new Error(result.message);
    const seen = await previewSheet(db, cube, result.report);
    expect([seen.additions.length, seen.builtIn.length, seen.unchanged.length]).toEqual([8, 370, 0]);
    // Looking changes nothing.
    expect(await list()).toEqual(before);
    const { added, marked } = await saveSheet(db, sheetItems(seen));
    expect([added.length, marked.length]).toEqual([8, 370]);
    const now = await list();
    expect(now).toHaveLength(826);
    expect(now.filter(({ id }) => before.some((old) => old.id === id)).map(({ id, case: name, text, isMain }) => [id, name, text, isMain]))
      .toEqual(before.map(({ id, case: name, text, isMain }) => [id, name, text, isMain]));
    expect(await removeBuiltIn(db)).toBe(448);
    const left = await listAlgorithms(db);
    expect(left).toHaveLength(378);
    expect(left.every(({ isMain, source }) => isMain && source === "sheet")).toBe(true);
    for (const { case: name, text } of eight) expect(await mainText(name)).toBe(first(text));
    const again = await previewSheet(db, cube, result.report);
    expect([again.additions.length, again.builtIn.length, again.unchanged.length]).toEqual([0, 0, 378]);
    expect(left.map((each) => checkAlgorithm(cube, each, each.case))).toEqual(left);
  });

  test("a built-in one that is second in the sheet stays the main one, as the app says before saving", async () => {
    await firstUse(db);
    await saveSheet(db, sheetItems(await preview(forPairs(pairs(), first, (text) => text))));
    await removeBuiltIn(db);
    for (const { case: name, text } of pairs()) expect(await mainText(name)).toBe(text);
  });

  test("twice in the sheet: marked once", async () => {
    await firstUse(db);
    const seen = await preview(forPairs(pairs(), (text) => text, (text) => text));
    expect([seen.additions.length, seen.builtIn.length, seen.repeated.length]).toEqual([0, 18, 18]);
    expect((await saveSheet(db, sheetItems(seen))).marked).toHaveLength(18);
  });

  test("another tab removes the set before he saves: his whole sheet is saved, in its order", async () => {
    stopClock();
    await firstUse(db);
    const seen = await preview(forPairs(pairs(), (text) => text, first));
    await removeBuiltIn(await open("one"));
    const { added, marked } = await saveSheet(db, sheetItems(seen));
    expect([added.length, marked.length]).toEqual([36, 0]);
    for (const { case: name, text } of pairs()) expect(await mainText(name)).toBe(text);
  });

  test("another tab puts the set in before he saves: they are marked, not doubled", async () => {
    await declineBuiltIn(db);
    const seen = await preview(forPairs(pairs(), (text) => text));
    await addBuiltIn(await open("one"), set, "fill");
    expect((await saveSheet(db, sheetItems(seen))).marked).toHaveLength(18);
    expect(await list()).toHaveLength(818);
  });

  test("the disk is full while saving: nothing is marked", async () => {
    await firstUse(db);
    const before = await list();
    const seen = await preview(forPairs(pairs(), (text) => text, second));
    const { put } = IDBObjectStore.prototype;
    let puts = 0;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (++puts > 20) throw new DOMException("made up", "QuotaExceededError");
      return put.apply(this, args);
    });
    await expect(saveSheet(db, sheetItems(seen))).rejects.toThrow("no space left");
    spy.mockRestore();
    expect(await list()).toEqual(before);
  });

  test("typed in the same moment: the first one becomes the main one", async () => {
    stopClock();
    for (let i = 0; i < 10; i++) {
      freshBrowser();
      db = await open("one");
      await putBackBuiltIn(db, set.find((each) => each.case === AB)!);
      for (const text of [Aa, first(Aa), second(Aa)]) await add(text);
      await removeBuiltIn(db);
      expect(await mainText(AB)).toBe(Aa);
    }
  });
});

test("built-in ones from an earlier version are counted, but not edited ones or other pairs", async () => {
  await firstUse(db);
  const [edited] = await listAlgorithms(db, AB);
  await editAlgorithm(db, cube, edited, Aa);
  const later = set.slice(0, 100).map((each, i) => (i < 10 || each.case === AB ? { ...each, text: `U U' ${each.text}` } : each));
  const others = later.filter((each, i) => each.text !== set[i].text && each.case !== AB);
  expect(countOlder(set, await list())).toBe(0);
  expect(countOlder(later, await list())).toBe(others.length);
});
