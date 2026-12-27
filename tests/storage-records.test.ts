import { IDBDatabase as FakeDatabase } from "fake-indexeddb";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_SCHEME } from "../src/algs/lettering";
import { checkSheet } from "../src/algs/sheet";
import { loadCube, type KPuzzle } from "../src/cube/state";
import {
  addAlgorithm, deleteAlgorithm, editAlgorithm, listAlgorithms, setMainAlgorithm, type NewAlgorithm,
} from "../src/storage/algorithms";
import { MAX_MS, MAX_TURNS } from "../src/storage/check";
import { exportAttemptsCsv } from "../src/storage/csv";
import { done, transact } from "../src/storage/database";
import { addAttempt, endSession, listAttempts, listSessions, startSession } from "../src/storage/history";
import { DEFAULT_SETTINGS, readSettings, saveSettings } from "../src/storage/settings";
import { previewSheet, saveSheet } from "../src/storage/sheet";
import { INVALID_REASONS, type Attempt, type Settings } from "../src/storage/types";
import { AA_BRACKET, AA_TURNED, AB, Aa, Ab, BA, defaultLettering, freshBrowser, fromCube, newAttempt, newSession, open, sheet, typed } from "./storage-helpers";

let cube: KPuzzle;
let db: IDBDatabase;
beforeAll(async () => {
  cube = await loadCube();
});
beforeEach(async () => {
  freshBrowser();
  db = await open();
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function add(given: NewAlgorithm) {
  const result = await addAlgorithm(db, cube, given);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}
/** As a page does that has just read them. */
const save = async (changes: Partial<Settings>) => saveSettings(db, changes, (await readSettings(db)).settings);
const mains = async (name: string) => (await listAlgorithms(db, name)).filter(({ isMain }) => isMain).map(({ id }) => id);

describe("settings", () => {
  test("start from the spec's defaults", async () => {
    expect(await readSettings(db)).toEqual({ settings: DEFAULT_SETTINGS, saved: [], damaged: [], problems: [] });
    expect(DEFAULT_SETTINGS).toMatchObject({ edgeBuffer: "UF", cornerBuffer: "UFR", hold: { top: "U", front: "L" } });
  });

  test("are saved separately", async () => {
    await save({ hold: { top: "D", front: "F" } });
    await save({ cornerBuffer: "ULB" });
    const { settings, saved } = await readSettings(db);
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, hold: { top: "D", front: "F" }, cornerBuffer: "UBL" });
    expect(saved).toEqual(["cornerBuffer", "hold"]);
  });

  test("that are the same as the default still count as chosen", async () => {
    expect(await save({ edgeBuffer: "UF" })).toEqual({ ok: true, value: DEFAULT_SETTINGS });
    expect((await readSettings(db)).saved).toEqual(["edgeBuffer"]);
  });

  test("that are wrong are not saved", async () => {
    const twice = { ...DEFAULT_SCHEME, edge: { ...DEFAULT_SCHEME.edge, UB: "B" } };
    for (const wrong of [
      { hold: { top: "U", front: "D" } as const },
      { edgeBuffer: "UFR" },
      { cornerBuffer: "UF" },
      { lettering: twice },
      { hold: { top: "D", front: "F" } as const, cornerBuffer: "XYZ" },
    ]) {
      expect(await save(wrong)).toMatchObject({ ok: false });
    }
    expect((await readSettings(db)).saved).toEqual([]);
  });

  test("from an old page do not undo a newer change", async () => {
    const seen = (await readSettings(db)).settings;
    const other = await open();
    expect(await saveSettings(db, { edgeBuffer: "DF" }, seen)).toMatchObject({ ok: true });
    // Another setting is no conflict.
    expect(await saveSettings(other, { cornerBuffer: "UBL" }, seen)).toMatchObject({ ok: true });
    const refused = await saveSettings(other, { edgeBuffer: "UB", hold: { top: "D", front: "F" } }, seen);
    expect(refused).toEqual({ ok: false, message: expect.stringContaining("has been changed since") });
    const now = await readSettings(db);
    expect(now.settings).toEqual({ ...DEFAULT_SETTINGS, edgeBuffer: "DF", cornerBuffer: "UBL" });
    expect(await saveSettings(other, { edgeBuffer: "UB" }, now.settings)).toMatchObject({ ok: true });
  });

  test("are as the page showed them even if it has their fields in another order", async () => {
    const seen = { ...DEFAULT_SETTINGS, hold: { front: "L", top: "U" } as const };
    expect(await saveSettings(db, { hold: { top: "D", front: "F" } }, seen)).toMatchObject({ ok: true });
    expect(await saveSettings(db, { hold: { top: "F", front: "U" } }, seen)).toMatchObject({ ok: false });
    expect(await saveSettings(db, { hold: { top: "F", front: "U" } }, { ...seen, hold: null as never })).toMatchObject({ ok: false });
  });

  test("that were damaged are replaced by the default, with a message", async () => {
    await save({ edgeBuffer: "DF" });
    await transact(db, "readwrite", ["settings"], (tx) => {
      tx.objectStore("settings").put({ key: "hold", value: { top: "U" } });
    });
    expect(await readSettings(db)).toEqual({
      settings: { ...DEFAULT_SETTINGS, edgeBuffer: "DF" },
      saved: ["edgeBuffer"],
      damaged: ["hold"],
      problems: ['hold has no "front".'],
    });
  });
});

describe("algorithms", () => {
  test("the first for a case is the main one, and choosing another replaces it", async () => {
    const first = await add(typed(AB, Aa));
    const second = await add(typed(AB, AA_BRACKET));
    const other = await add(typed(BA, Ab));
    expect([first, second, other].map(({ isMain }) => isMain)).toEqual([true, false, true]);
    await setMainAlgorithm(db, second.id);
    expect(await mains(AB)).toEqual([second.id]);
    expect(await mains(BA)).toEqual([other.id]);
    await deleteAlgorithm(db, second.id);
    expect(await mains(AB)).toEqual([]);
    const third = await add(typed(AB, AA_BRACKET));
    expect(await mains(AB)).toEqual([third.id]);
  });

  test("choosing two at once still leaves one, and the database refuses a second", async () => {
    const all = [await add(typed(AB, Aa)), await add(typed(AB, AA_BRACKET)), await add(fromCube(AB, Aa))];
    await Promise.all(all.map(({ id }) => setMainAlgorithm(db, id)));
    expect(await mains(AB)).toHaveLength(1);
    const forced = transact(db, "readwrite", ["algorithms"], (tx) => {
      for (const { id } of all) tx.objectStore("algorithms").put({ ...all[0], id, mainCase: AB });
    });
    await expect(forced).rejects.toMatchObject({ code: "failed" });
    expect(await mains(AB)).toHaveLength(1);
  });

  test("must do their case and be readable", async () => {
    for (const [name, text] of [[AB, Ab], [AB, "R U R' U'"], [AB, "R U ("], [AB, ""], ["UFR>UBL>ULB", Aa], ["UFR>ULB>UBR", Aa]]) {
      expect(await addAlgorithm(db, cube, typed(name, text))).toMatchObject({ ok: false });
    }
    expect(await addAlgorithm(db, cube, typed(AB, Ab))).toEqual({
      ok: false,
      message: `The algorithm.text does ${BA}, not ${AB}.`,
    });
    expect(await listAlgorithms(db)).toEqual([]);
  });

  test("that could not be read again once tidied are refused", async () => {
    // Under 1000 characters as typed, but over once there are spaces.
    const text = `${Aa}${"R'R".repeat(240)}`;
    expect(text.length).toBeLessThan(1000);
    expect(await addAlgorithm(db, cube, typed(AB, text))).toMatchObject({ ok: false, message: expect.stringContaining("too long") });
  });

  test("the same one is not saved twice", async () => {
    await add(typed(AB, Aa));
    expect(await addAlgorithm(db, cube, typed(AB, `  ${Aa}`))).toMatchObject({ ok: false });
    const second = await add(typed(AB, AA_BRACKET));
    expect(await editAlgorithm(db, cube, second, Aa)).toMatchObject({ ok: false });
    expect(await listAlgorithms(db)).toHaveLength(2);
  });

  test("editing keeps the case, id and main one", async () => {
    const before = await add(typed(AB, Aa));
    expect(await editAlgorithm(db, cube, before, Ab)).toMatchObject({ ok: false });
    expect(await editAlgorithm(db, cube, before, null)).toMatchObject({ ok: false });
    expect(await editAlgorithm(db, cube, before, Aa)).toEqual({ ok: true, value: before, endsTurned: false });
    expect(await editAlgorithm(db, cube, before, AA_BRACKET)).toEqual({
      ok: true, value: { ...before, text: AA_BRACKET }, endsTurned: false,
    });
    await deleteAlgorithm(db, before.id);
    await expect(editAlgorithm(db, cube, before, Aa)).rejects.toMatchObject({ code: "not-found" });
  });

  test("saving one without a change is fine beside a recording with the same text", async () => {
    const before = await add(typed(AB, Aa));
    await add(fromCube(AB, Aa, Aa));
    expect(await editAlgorithm(db, cube, before, Aa)).toEqual({ ok: true, value: before, endsTurned: false });
  });

  test("from the cube keep their turns, times and hold", async () => {
    const given = fromCube(AB, Aa);
    const saved = await add(given);
    expect(saved).toMatchObject(given);
    const edited = await editAlgorithm(db, cube, saved, Aa);
    expect(edited).toEqual({ ok: true, value: { ...saved, text: Aa }, endsTurned: false });
  });

  test("from the cube may have no times at all", async () => {
    const given = fromCube(AB, Aa) as Extract<NewAlgorithm, { source: "cube" }>;
    const untimed = { ...given, turnMs: given.turnMs.map(() => null), turnTiming: null };
    expect(await add(untimed)).toMatchObject(untimed);
  });

  test("only ones from the cube have turns, times, timing or a hold", async () => {
    const { faceTurns, turnMs, hold } = fromCube(AB, Aa) as Extract<NewAlgorithm, { source: "cube" }>;
    for (const extra of [{ faceTurns }, { turnMs }, { turnTiming: "device" }, { hold }]) {
      expect(await addAlgorithm(db, cube, { ...typed(AB, Aa), ...extra } as NewAlgorithm)).toMatchObject({ ok: false });
    }
  });

  test("an edit from an old page does not undo a newer one", async () => {
    const seen = await add(typed(AB, Aa));
    const other = await open();
    const newer = await editAlgorithm(db, cube, seen, AA_BRACKET);
    const late = await editAlgorithm(other, cube, seen, `(${Aa})`);
    expect(late).toEqual({ ok: false, message: expect.stringContaining("has been changed since") });
    expect(await listAlgorithms(db)).toEqual([newer.ok && newer.value]);
  });

  test("an edit does not undo a newer choice of main one", async () => {
    await add(typed(AB, Aa));
    const seen = await add(typed(AB, AA_BRACKET));
    await setMainAlgorithm(db, seen.id);
    expect(await editAlgorithm(db, cube, seen, `(${Aa})`)).toMatchObject({ ok: true, value: { isMain: true } });
    expect(await mains(AB)).toEqual([seen.id]);
  });

  test("that leave the cube turned are saved, and reported when added or edited", async () => {
    const added = await addAlgorithm(db, cube, typed(AB, AA_TURNED));
    expect(added).toMatchObject({ ok: true, value: { text: AA_TURNED }, endsTurned: true });
    if (!added.ok) return;
    expect(await editAlgorithm(db, cube, added.value, Aa)).toMatchObject({ ok: true, endsTurned: false });
    const performed = await addAlgorithm(db, cube, fromCube(AB, Aa));
    expect(performed).toMatchObject({ ok: true, endsTurned: false });
    if (performed.ok) expect(await editAlgorithm(db, cube, performed.value, AA_TURNED)).toMatchObject({ ok: true, endsTurned: true });
  });

  test("with too many turns are refused", async () => {
    const given = fromCube(AB, Aa) as Extract<NewAlgorithm, { source: "cube" }>;
    // Four of the same turn do nothing, so only the number is wrong.
    const long = [...given.faceTurns, ...Array(MAX_TURNS).fill("R" as const)];
    const result = await addAlgorithm(db, cube, { ...given, faceTurns: long, turnMs: long.map((_, i) => i) });
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("more than 10000 turns") });
  });

  test("from the cube must do their case in the hold given", async () => {
    const given = fromCube(AB, Aa) as Extract<NewAlgorithm, { source: "cube" }>;
    for (const wrong of [
      { ...given, hold: { top: "U", front: "F" } as const },
      { ...given, text: Ab },
      { ...given, faceTurns: given.faceTurns.slice(1), turnMs: given.turnMs.slice(1) },
      { ...given, turnMs: given.turnMs.slice(1) },
      { ...given, turnMs: given.turnMs.map((t) => (t === null ? null : t + 5)) },
      { ...given, turnTiming: null },
      { ...given, turnMs: given.turnMs.map(() => null) },
      { ...given, turnTiming: "guess" as never },
    ]) {
      expect(await addAlgorithm(db, cube, wrong)).toMatchObject({ ok: false });
    }
  });
});

describe("sheet import", () => {
  // Column first: row UBR under UBL is UFR > UBL > UBR.
  const good = () => sheet(cube, [["", Ab], [Aa, ""]]);

  test("adds the right cells and refuses the rest, with reasons", async () => {
    const report = sheet(cube, [["R", Ab, "R U R' U'"], [Aa, "", `[y2: ${Aa}]`], ["R U (", "", ""]]);
    const preview = await previewSheet(db, cube, report);
    expect(await listAlgorithms(db)).toEqual([]);
    expect(preview.additions.map(({ algorithm }) => [algorithm.case, algorithm.text])).toEqual([[BA, Ab], [AB, Aa]]);
    expect(preview.refused.map(({ reason }) => reason).sort()).toEqual(["not-a-3-cycle", "other-pair", "same-piece", "unreadable"]);
    expect(preview.refused.every(({ message }) => message.endsWith("."))).toBe(true);
    expect(preview.missing).toBe(1);

    const { added } = await saveSheet(db, preview.additions);
    expect(added).toHaveLength(2);
    expect(await listAlgorithms(db)).toEqual(expect.arrayContaining(added));
    expect(added.every(({ isMain, source }) => isMain && source === "sheet")).toBe(true);
  });

  test("again changes nothing, even from an old preview", async () => {
    const preview = await previewSheet(db, cube, good());
    await saveSheet(db, preview.additions);
    const before = await listAlgorithms(db);
    expect(await saveSheet(db, preview.additions)).toEqual({ added: [], marked: [] });
    const again = await previewSheet(db, cube, good());
    expect(again.additions).toEqual([]);
    expect(again.unchanged).toHaveLength(2);
    expect(await listAlgorithms(db)).toEqual(before);
  });

  test("never overwrites: a different algorithm is added beside the main one", async () => {
    const mine = await add(typed(AB, AA_BRACKET));
    const preview = await previewSheet(db, cube, good());
    expect(preview.additions.find(({ algorithm }) => algorithm.case === AB)?.alongside).toEqual([mine]);
    await saveSheet(db, preview.additions);
    expect(await listAlgorithms(db, AB)).toHaveLength(2);
    expect(await mains(AB)).toEqual([mine.id]);
  });

  test("an edited one counts as typed, but only once its text changes", async () => {
    const { added: [first] } = await saveSheet(db, (await previewSheet(db, cube, good())).additions);
    const same = await editAlgorithm(db, cube, first, first.text);
    expect(same).toMatchObject({ ok: true, value: { source: "sheet" } });
    expect(await editAlgorithm(db, cube, first, `(${first.text})`)).toMatchObject({ ok: true, value: { source: "typed" } });
  });

  test("a case that is in the sheet twice", async () => {
    const twice = (second: string) => {
      const result = checkSheet(cube, `,UBL,UBR\nUBR,${Aa},\nUBR,${second},`, { buffer: "UFR", lettering: defaultLettering() });
      if (!result.ok) throw new Error(result.message);
      return previewSheet(db, cube, result.report);
    };
    const repeated = await twice(Aa);
    expect([repeated.additions.length, repeated.unchanged, repeated.repeated.map(({ cell, of }) => [cell.row, of.row])]).toEqual([1, [], [[3, 2]]]);
    const different = await twice(AA_BRACKET);
    expect(different.additions.map(({ becomesMain }) => becomesMain)).toEqual([true, false]);
    const { added } = await saveSheet(db, different.additions);
    expect(added.map(({ text, isMain }) => [text, isMain])).toEqual([[Aa, true], [AA_BRACKET, false]]);
    // Once it is saved, both cells are.
    expect(await twice(Aa)).toMatchObject({ additions: [], repeated: [], unchanged: [{ row: 2 }, { row: 3 }] });
  });

  test("lists the cells that leave the cube turned, new or not", async () => {
    const report = sheet(cube, [["", Ab], [AA_TURNED, ""], ["x", ""]]);
    const preview = await previewSheet(db, cube, report);
    expect(preview.refused).toHaveLength(1);
    expect(preview.endsTurned.map(({ text }) => text)).toEqual([AA_TURNED]);
    await saveSheet(db, preview.additions);
    const again = await previewSheet(db, cube, report);
    expect(again.additions).toEqual([]);
    expect(again.endsTurned.map(({ text }) => text)).toEqual([AA_TURNED]);
  });

  test("says when it looks swapped, and refuses inverses", async () => {
    const third = [`[y': ${Aa}]`];
    const report = sheet(cube, [["", Aa, `[y2: ${Ab}]`], [Ab, "", `[y': ${Ab}]`], [`[y2: ${Aa}]`, ...third]]);
    const preview = await previewSheet(db, cube, report);
    expect(preview.looksSwapped).toBe(true);
    expect(preview.refused.some(({ reason }) => reason === "inverse")).toBe(true);
  });
});

describe("history", () => {
  test("keeps sessions and attempts, oldest first", async () => {
    const session = await startSession(db, newSession());
    const later = await addAttempt(db, { ...newAttempt(session.id), promptedAt: "2026-01-31T09:31:00.000Z" });
    const first = await addAttempt(db, newAttempt(session.id));
    expect(first).toEqual({ ...newAttempt(session.id), id: first.id });
    expect(await listAttempts(db)).toEqual([first, later]);
    expect(await listAttempts(db, { case: AB })).toHaveLength(2);
    expect(await listAttempts(db, { case: BA })).toEqual([]);
    expect(await listAttempts(db, { sessionId: session.id })).toHaveLength(2);
    const ended = await endSession(db, session.id, "2026-01-31T09:40:00.000Z");
    expect(await listSessions(db)).toEqual([{ ...session, endedAt: ended.endedAt }]);
  });

  test("attempts for one case or session are also oldest first", async () => {
    const { id } = await startSession(db, newSession());
    const times = Array.from({ length: 10 }, (_, i) => `2026-01-31T09:3${9 - i}:00.000Z`);
    for (const promptedAt of times) await addAttempt(db, { ...newAttempt(id), promptedAt });
    for (const only of [{ case: AB }, { sessionId: id }]) {
      expect((await listAttempts(db, only)).map(({ promptedAt }) => promptedAt)).toEqual([...times].reverse());
    }
  });

  test("keep what was on offer, whether it was shown, and where a recovery began", async () => {
    const { id } = await startSession(db, newSession());
    const algorithm = await add(typed(AB, Aa));
    const given = { ...newAttempt(id), algorithmId: algorithm.id, recovered: true, recoveredFrom: 1, hinted: true };
    const saved = await addAttempt(db, given);
    expect(saved).toMatchObject(given);
    expect(await addAttempt(db, { ...given, recoveredFrom: 3, algorithmId: null })).toMatchObject({ recoveredFrom: 3, hinted: true });
    await deleteAlgorithm(db, algorithm.id);
    expect(await addAttempt(db, given)).toMatchObject({ algorithmId: algorithm.id });
    expect((await listAttempts(db)).map(({ id }) => id)).toContain(saved.id);
  });

  test("an algorithm for another case is refused", async () => {
    const { id } = await startSession(db, newSession());
    const other = await add(typed(BA, Ab));
    await expect(addAttempt(db, { ...newAttempt(id), algorithmId: other.id })).rejects.toMatchObject({
      code: "invalid", message: "The attempt's algorithm is for another case.",
    });
    expect(await listAttempts(db)).toEqual([]);
  });

  test("a prompt left open for days, a corrected clock and times that go backwards are kept", async () => {
    const { id } = await startSession(db, newSession());
    for (const change of [
      { recallMs: 3 * 24 * 60 * 60 * 1000 },
      { recallMs: MAX_MS },
      { endedAt: "2026-01-31T09:29:59.000Z" },
      { moveMs: [0, -12.5, 180, 90] },
    ]) {
      expect(await addAttempt(db, { ...newAttempt(id), ...change })).toMatchObject(change);
    }
  });

  test("an attempt may have as many turns as the limit", async () => {
    const { id } = await startSession(db, newSession());
    const moves = Array(MAX_TURNS).fill("R" as const);
    expect((await addAttempt(db, { ...newAttempt(id), moves, moveMs: moves.map((_, i) => i) })).moves).toHaveLength(MAX_TURNS);
    const more = [...moves, "R" as const];
    await expect(addAttempt(db, { ...newAttempt(id), moves: more, moveMs: more.map((_, i) => i) })).rejects.toMatchObject({
      message: expect.stringContaining("more than 10000 turns"),
    });
  });

  test("attempts with the same time are in the order of their session and number", async () => {
    const at = "2026-01-31T09:35:00.000Z";
    const sessions = [await startSession(db, newSession()), await startSession(db, newSession())].map(({ id }) => id).sort();
    const wanted = sessions.flatMap((sessionId) => [2, 3, 10, 11].map((number) => ({ sessionId, number })));
    // Saved in another order, and their random ids are in yet another.
    for (const each of [...wanted].reverse()) await addAttempt(db, { ...newAttempt(each.sessionId), number: each.number, promptedAt: at });
    const first = await addAttempt(db, { ...newAttempt(sessions[1]), number: 12, promptedAt: "2026-01-31T09:34:59.999Z" });
    const order = (list: Attempt[]) => list.map(({ sessionId, number }) => ({ sessionId, number }));
    const all = [{ sessionId: first.sessionId, number: 12 }, ...wanted];
    expect(order(await listAttempts(db))).toEqual(all);
    expect(order(await listAttempts(db, { case: AB }))).toEqual(all);
    expect(order(await listAttempts(db, { sessionId: sessions[0] }))).toEqual(wanted.slice(0, 4));
    const lines = (await exportAttemptsCsv(db)).csv.trimEnd().split("\r\n").map((line) => line.split(","));
    const column = (name: string) => lines[0].indexOf(name);
    expect(lines.slice(1).map((cells) => ({ sessionId: cells[column("sessionId")], number: Number(cells[column("number")]) }))).toEqual(all);
  });

  test("saving waits for the disk", async () => {
    const start = vi.spyOn(FakeDatabase.prototype, "transaction");
    const { id } = await startSession(db, newSession());
    await addAttempt(db, newAttempt(id));
    expect(start.mock.calls.map(([, mode, options]) => [mode, options?.durability])).toEqual([["readwrite", "strict"], ["readwrite", "strict"]]);
  });

  test("missing times stay null", async () => {
    const { id } = await startSession(db, newSession());
    const skipped: Omit<Attempt, "id"> = {
      ...newAttempt(id), outcome: "skipped", done: null, recallMs: null, recallTiming: null, executionMs: null,
      moveMs: [null, null, null, null], moveTiming: null, startFacelets: null,
    };
    expect(await addAttempt(db, skipped)).toMatchObject(skipped);
  });

  test("invalid attempts say why, and only they do", async () => {
    const { id } = await startSession(db, newSession());
    const invalid = { ...newAttempt(id), outcome: "invalid", done: null, executionMs: null } as const;
    for (const invalidReason of INVALID_REASONS) {
      expect(await addAttempt(db, { ...invalid, invalidReason })).toMatchObject({ outcome: "invalid", invalidReason });
      await expect(addAttempt(db, { ...newAttempt(id), invalidReason })).rejects.toMatchObject({ code: "invalid" });
    }
    for (const invalidReason of [null, "tired" as never]) {
      await expect(addAttempt(db, { ...invalid, invalidReason })).rejects.toMatchObject({ code: "invalid" });
    }
  });

  test("a session keeps the trainer's settings, and refuses ones that make no sense", async () => {
    const { trainer } = newSession();
    const other = { ...trainer, timeLimitMs: 8000, besideInverse: true, judgeRepeatedMs: 900 };
    expect(await startSession(db, { ...newSession(), trainer: other })).toMatchObject({ trainer: other });
    const { missedAfter: _, ...missing } = trainer;
    const wrong: unknown[] = [
      null, missing, { ...trainer, hold: { top: "U", front: "F" } },
      { ...trainer, restMs: 0 }, { ...trainer, restMs: "150" }, { ...trainer, confirmMs: null }, { ...trainer, timeLimitMs: MAX_MS + 1 },
      { ...trainer, judgeMs: 149 }, { ...trainer, judgeRepeatedMs: 499 }, { ...trainer, avoidRecent: 1.5 }, { ...trainer, missedAfter: -1 },
      { ...trainer, besideInverse: "no" },
    ];
    for (const given of wrong) {
      await expect(startSession(db, { ...newSession(), trainer: given as never }), JSON.stringify(given)).rejects.toMatchObject({ code: "invalid" });
    }
    expect(await listSessions(db)).toHaveLength(1);
  });

  test("a session says how many cases it had", async () => {
    expect(await startSession(db, { ...newSession(), caseCount: 1 })).toMatchObject({ caseCount: 1 });
    const { caseCount: _, ...missing } = newSession();
    await expect(startSession(db, missing as never)).rejects.toMatchObject({ code: "invalid" });
    for (const caseCount of [0, -1, 1.5, NaN, null, "54"]) {
      await expect(startSession(db, { ...newSession(), caseCount: caseCount as never }), String(caseCount)).rejects.toMatchObject({ code: "invalid" });
    }
    expect(await listSessions(db)).toHaveLength(1);
  });

  test("refuses records that contradict themselves or have no session", async () => {
    const { id } = await startSession(db, newSession());
    const wrong: [string, Partial<Attempt>][] = [
      ["unknown session", { sessionId: "11111111-1111-4111-8111-111111111111" }],
      ["times without quality", { moveTiming: null }],
      ["quality without time", { recallMs: null }],
      ["execution without times", { moveMs: [null, null, null, null], moveTiming: null }],
      ["lengths differ", { moves: ["R"] }],
      ["half turn in the lead-in", { leadIn: ["R2"] as never }],
      ["no lead-in", { leadIn: null as never }],
      ["numbered from 0", { number: 0 }],
      ["half a number", { number: 1.5 }],
      ["no number", { number: null as never }],
      ["half turn", { moves: ["R2", "U", "U", "U"] as never }],
      ["correct but not done", { done: BA }],
      ["incorrect but done", { outcome: "incorrect" }],
      ["recovered but skipped", { outcome: "skipped", recovered: true, recoveredFrom: 2 }],
      ["timing without times", { moveMs: [null, null, null, null], executionMs: null }],
      ["recovered without a start", { recovered: true }],
      ["a start without being recovered", { recoveredFrom: 2 }],
      ["recovered from the first turn", { recovered: true, recoveredFrom: 0 }],
      ["recovered after the last turn", { recovered: true, recoveredFrom: 4 }],
      ["recovered between turns", { recovered: true, recoveredFrom: 1.5 }],
      ["no end", { endedAt: null as never }],
      ["hint unknown", { hinted: null as never }],
      ["not an algorithm's id", { algorithmId: "Aa" }],
      ["not a number", { recallMs: Number.NaN }],
      ["negative recall", { recallMs: -0.1 }],
      ["negative execution", { executionMs: -0.1 }],
      ["recall over a year", { recallMs: MAX_MS + 1 }],
      ["move time over a year", { moveMs: [0, null, 180, MAX_MS + 1] }],
      ["move time a year backwards", { moveMs: [0, null, 180, -MAX_MS - 1] }],
      ["impossible cube", { startFacelets: "U".repeat(54) }],
      ["not a date", { promptedAt: "2026-02-31T09:30:00.000Z" }],
    ];
    for (const [why, change] of wrong) {
      await expect(addAttempt(db, { ...newAttempt(id), ...change }), why).rejects.toMatchObject({ code: "invalid" });
    }
    expect(await listAttempts(db)).toEqual([]);
  });

  test("a MAC address or device name cannot be saved in any field", async () => {
    // SYNTHETIC: not a real address.
    const secrets = ["AA:BB:CC:00:11:22", "aabbcc001122", "GAN12ui_1122"];
    const session = await startSession(db, newSession());
    const attempt = newAttempt(session.id);
    for (const secret of secrets) {
      for (const name of [...Object.keys(newSession()), "deviceName", "mac"]) {
        await expect(startSession(db, { ...newSession(), [name]: secret }), name).rejects.toMatchObject({ code: "invalid" });
      }
      for (const name of [...Object.keys(attempt), "deviceName", "mac"]) {
        await expect(addAttempt(db, { ...attempt, [name]: secret }), name).rejects.toMatchObject({ code: "invalid" });
      }
      for (const given of [typed(AB, Aa), fromCube(AB, Aa)]) {
        // `source` picks which other fields are allowed, and is a fixed word.
        for (const name of [...Object.keys(given), "deviceName", "mac"]) {
          expect(await addAlgorithm(db, cube, { ...given, [name]: secret } as NewAlgorithm), name).toMatchObject({ ok: false });
        }
      }
      expect(await save({ edgeBuffer: secret })).toMatchObject({ ok: false });
      const letters = { ...DEFAULT_SCHEME, edge: { ...DEFAULT_SCHEME.edge, UB: secret } };
      expect(await save({ lettering: letters })).toMatchObject({ ok: false });
    }
    const rows = await transact(db, "readonly", ["sessions", "attempts", "algorithms", "settings"], (tx) =>
      Promise.all([...tx.objectStoreNames].map((name) => done<unknown[]>(tx.objectStore(name).getAll()))),
    );
    expect(rows.flat()).toEqual([session]);
  });
});
