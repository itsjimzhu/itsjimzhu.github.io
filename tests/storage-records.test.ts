import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { DEFAULT_SCHEME } from "../src/algs/lettering";
import { loadCube, type KPuzzle } from "../src/cube/state";
import {
  addAlgorithm, deleteAlgorithm, editAlgorithm, listAlgorithms, setMainAlgorithm, type NewAlgorithm,
} from "../src/storage/algorithms";
import { done, transact } from "../src/storage/database";
import { addAttempt, endSession, listAttempts, listSessions, startSession } from "../src/storage/history";
import { DEFAULT_SETTINGS, readSettings, saveSettings } from "../src/storage/settings";
import { previewSheet, saveSheet } from "../src/storage/sheet";
import type { Attempt } from "../src/storage/types";
import { AA_BRACKET, AB, Aa, Ab, BA, freshBrowser, fromCube, newAttempt, newSession, open, sheet, typed } from "./storage-helpers";

let cube: KPuzzle;
let db: IDBDatabase;
beforeAll(async () => {
  cube = await loadCube();
});
beforeEach(async () => {
  freshBrowser();
  db = await open();
});

async function add(given: NewAlgorithm) {
  const result = await addAlgorithm(db, cube, given);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}
const mains = async (name: string) => (await listAlgorithms(db, name)).filter(({ isMain }) => isMain).map(({ id }) => id);

describe("settings", () => {
  test("start from the spec's defaults", async () => {
    expect(await readSettings(db)).toEqual({ settings: DEFAULT_SETTINGS, saved: [], problems: [] });
    expect(DEFAULT_SETTINGS).toMatchObject({ buffers: { edge: "UF", corner: "UFR" }, hold: { top: "U", front: "F" } });
  });

  test("are saved separately", async () => {
    await saveSettings(db, { hold: { top: "D", front: "F" } });
    await saveSettings(db, { buffers: { edge: "DF", corner: "ULB" } });
    const { settings, saved } = await readSettings(db);
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, hold: { top: "D", front: "F" }, buffers: { edge: "DF", corner: "UBL" } });
    expect(saved).toEqual(["buffers", "hold"]);
  });

  test("that are wrong are not saved", async () => {
    const twice = { ...DEFAULT_SCHEME, edge: { ...DEFAULT_SCHEME.edge, UB: "B" } };
    for (const wrong of [
      { hold: { top: "U", front: "D" } as const },
      { buffers: { edge: "UFR", corner: "UFR" } },
      { lettering: twice },
      { hold: { top: "D", front: "F" } as const, buffers: { edge: "UF", corner: "XYZ" } },
    ]) {
      expect(await saveSettings(db, wrong)).toMatchObject({ ok: false });
    }
    expect((await readSettings(db)).saved).toEqual([]);
  });

  test("that were damaged are replaced by the default, with a message", async () => {
    await saveSettings(db, { buffers: { edge: "DF", corner: "UFR" } });
    await transact(db, "readwrite", ["settings"], (tx) => {
      tx.objectStore("settings").put({ key: "hold", value: { top: "U" } });
    });
    const { settings, problems } = await readSettings(db);
    expect(settings.hold).toEqual({ top: "U", front: "F" });
    expect(settings.buffers.edge).toBe("DF");
    expect(problems).toEqual(['hold has no "front".']);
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
    expect(await editAlgorithm(db, cube, second.id, Aa)).toMatchObject({ ok: false });
    expect(await listAlgorithms(db)).toHaveLength(2);
  });

  test("editing keeps the case, id and main one", async () => {
    const before = await add(typed(AB, Aa));
    expect(await editAlgorithm(db, cube, before.id, Ab)).toMatchObject({ ok: false });
    expect(await editAlgorithm(db, cube, before.id, null)).toMatchObject({ ok: false });
    expect(await editAlgorithm(db, cube, before.id, AA_BRACKET)).toEqual({ ok: true, value: { ...before, text: AA_BRACKET } });
    await deleteAlgorithm(db, before.id);
    await expect(editAlgorithm(db, cube, before.id, Aa)).rejects.toMatchObject({ code: "not-found" });
  });

  test("from the cube keep their turns, times and hold", async () => {
    const given = fromCube(AB, Aa);
    const saved = await add(given);
    expect(saved).toMatchObject(given);
    const edited = await editAlgorithm(db, cube, saved.id, Aa);
    expect(edited).toEqual({ ok: true, value: { ...saved, text: Aa } });
  });

  test("from the cube must do their case in the hold given", async () => {
    const given = fromCube(AB, Aa) as Extract<NewAlgorithm, { source: "cube" }>;
    for (const wrong of [
      { ...given, hold: { top: "U", front: "F" } as const },
      { ...given, text: Ab },
      { ...given, faceTurns: given.faceTurns.slice(1), turnMs: given.turnMs.slice(1) },
      { ...given, turnMs: given.turnMs.slice(1) },
      { ...given, turnMs: given.turnMs.map((t) => (t === null ? null : t + 5)) },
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

    const added = await saveSheet(db, preview.additions);
    expect(added).toHaveLength(2);
    expect(await listAlgorithms(db)).toEqual(expect.arrayContaining(added));
    expect(added.every(({ isMain, source }) => isMain && source === "sheet")).toBe(true);
  });

  test("again changes nothing, even from an old preview", async () => {
    const preview = await previewSheet(db, cube, good());
    await saveSheet(db, preview.additions);
    const before = await listAlgorithms(db);
    expect(await saveSheet(db, preview.additions)).toEqual([]);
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

  test("missing times stay null", async () => {
    const { id } = await startSession(db, newSession());
    const skipped: Omit<Attempt, "id"> = {
      ...newAttempt(id), outcome: "skipped", done: null, recallMs: null, recallTiming: null, executionMs: null,
      moveMs: [null, null, null, null], moveTiming: null, startFacelets: null,
    };
    expect(await addAttempt(db, skipped)).toMatchObject(skipped);
  });

  test("refuses records that contradict themselves or have no session", async () => {
    const { id } = await startSession(db, newSession());
    const wrong: [string, Partial<Attempt>][] = [
      ["unknown session", { sessionId: "11111111-1111-4111-8111-111111111111" }],
      ["times without quality", { moveTiming: null }],
      ["quality without time", { recallMs: null }],
      ["execution without times", { moveMs: [null, null, null, null], moveTiming: null }],
      ["lengths differ", { moves: ["R"] }],
      ["half turn", { moves: ["R2", "U", "U", "U"] as never }],
      ["correct but not done", { done: BA }],
      ["incorrect but done", { outcome: "incorrect" }],
      ["recovered but skipped", { outcome: "skipped", recovered: true }],
      ["not a number", { recallMs: Number.NaN }],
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
      expect(await saveSettings(db, { buffers: { edge: secret, corner: "UFR" } })).toMatchObject({ ok: false });
      const letters = { ...DEFAULT_SCHEME, edge: { ...DEFAULT_SCHEME.edge, UB: secret } };
      expect(await saveSettings(db, { lettering: letters })).toMatchObject({ ok: false });
    }
    const rows = await transact(db, "readonly", ["sessions", "attempts", "algorithms", "settings"], (tx) =>
      Promise.all([...tx.objectStoreNames].map((name) => done<unknown[]>(tx.objectStore(name).getAll()))),
    );
    expect(rows.flat()).toEqual([session]);
  });
});
