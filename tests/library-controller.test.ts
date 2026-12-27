// The logic behind the algorithm screens, on a made-up browser. Everything is synthetic.
import { IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { Library, type LibraryDeps } from "../src/app/library/controller";
import { BACKUP_KEY } from "../src/app/library/backupNote";
import { madeUpSheet } from "../src/app/library/preview/madeUp";
import { columnName, sheetKind } from "../src/app/library/sheets";
import { loadCube, type KPuzzle } from "../src/cube/state";
import { addAlgorithm, listAlgorithms } from "../src/storage/algorithms";
import { putBackBuiltIn } from "../src/storage/builtIn";
import { addAttempt, startSession } from "../src/storage/history";
import { readSettings, saveSettings } from "../src/storage/settings";
import { done, transact } from "../src/storage/database";
import { MAX_FILE_LENGTH, exportTraining } from "../src/storage/transfer";
import type { Algorithm } from "../src/storage/types";
import { FakeStorage } from "./fake-browser";
import { AA_BRACKET, AA_TURNED, AB, Aa, Ab, BA, freshBrowser, fromCube, newAttempt, newSession, open, typed } from "./storage-helpers";

let cube: KPuzzle;
let db: IDBDatabase;
let library: Library;
let files: { name: string; type: string; text: string }[];
let now: Date;
let storage: FakeStorage;
let keeps: ReturnType<typeof vi.fn<() => Promise<boolean>>>;

const deps = (): LibraryDeps => ({
  db, cube,
  now: () => now,
  storage: () => storage as unknown as Storage,
  saveFile: (name, type, text) => void files.push({ name, type, text }),
  askToKeepData: keeps,
  reload: () => {},
  pause: async () => {},
  builtIn: false,
});
async function start(): Promise<Library> {
  library = new Library(deps());
  await library.actions.refresh();
  return library;
}

beforeAll(async () => void (cube = await loadCube()));
beforeEach(async () => {
  freshBrowser();
  db = await open("one");
  files = [];
  now = new Date(2026, 0, 31, 9, 5);
  storage = new FakeStorage();
  keeps = vi.fn(async () => true);
  await start();
});
afterEach(() => void vi.restoreAllMocks());

const state = () => library.getState();
const act = () => library.actions;
const message = () => state().message?.text;
const file = (text: string, name = "sheet.csv") => new File([text], name);
const row = (letters: string) => state().pairs.corner.rows.find((each) => each.letters === letters)!;
const outOfSpace = () =>
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
    throw new DOMException("made up", "QuotaExceededError");
  });
async function add(text: string, name = AB): Promise<Algorithm> {
  const result = await addAlgorithm(db, cube, typed(name, text));
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

const NAMES = ["UBL", "UBR", "UFL"];
/** Columns are the first letters: A, B and D. */
const small = (body: string[][], names = NAMES) =>
  [["UFR>x>y", ...names], ...names.map((name, i) => [name, ...(body[i] ?? [])])]
    .map((cells) => cells.map((cell) => `"${cell}"`).join(","))
    .join("\n");

describe("a sheet", () => {
  test("every kind of cell is sorted, and nothing is saved before the user says so", async () => {
    await add(AA_BRACKET);
    await add(Ab, BA);
    await act().openSheet(file(small([[Aa, Ab, Aa], [Aa, "", "R U Q"], ["R U R'", Ab, ""]])));
    const { report, kind, asked, saved } = state().sheet!;
    expect({ kind, asked, saved }).toEqual({ kind: "corner", asked: false, saved: null });
    expect(report).toMatchObject({ additions: 1, blank: 0, looksSwapped: false, headingProblems: [] });
    expect(report!.beside).toEqual([{ cell: "B3", letters: "AB", text: Aa, note: null }]);
    expect(report!.alreadySaved).toEqual([{ cell: "C2", letters: "BA", text: Ab, note: null }]);
    expect(report!.samePiece).toMatchObject([{ cell: "B2", letters: "AA", text: Aa }]);
    expect(report!.otherPair).toEqual([
      { cell: "D2", letters: "DA", text: Aa, note: "This does AB, not DA." },
      { cell: "C4", letters: "BD", text: Ab, note: "This does BA, not BD." },
    ]);
    expect(report!.unreadable).toEqual([{ cell: "D3", letters: "DB", text: "R U Q", note: '"Q" is not a move this app knows.' }]);
    expect(report!.notACycle).toMatchObject([
      { cell: "B4", letters: "AD", note: expect.stringContaining("something other than one 3-cycle from UFR") },
    ]);
    expect(await listAlgorithms(db)).toHaveLength(2);

    await act().saveSheet();
    expect(state().sheet!.saved).toBe(1);
    expect((await listAlgorithms(db)).map(({ text }) => text).sort()).toEqual([AA_BRACKET, Aa, Ab].sort());
    expect(row("AB").main!.text).toBe(AA_BRACKET);
  });

  test("an inverse, and one that leaves the cube turned", async () => {
    await act().openSheet(file(small([["", Aa], [AA_TURNED]])));
    expect(state().sheet!.report).toMatchObject({
      additions: 1,
      turned: [{ cell: "B3", letters: "AB", text: AA_TURNED }],
      inverse: [{ cell: "C2", letters: "BA", note: "This does AB, not BA. That is the inverse." }],
    });
  });

  test("with rows and columns swapped, says so", async () => {
    const csv = madeUpSheet(cube, "corner").split("\r\n").map((line) => line.split(","));
    const swapped = csv.map((cells, r) => cells.map((cell, c) => (r > 1 && c > 1 ? csv[c][r] : cell)).join(",")).join("\n");
    await act().openSheet(file(swapped));
    expect(state().sheet!.report).toMatchObject({ looksSwapped: true, additions: 0 });
    expect(state().sheet!.report!.inverse).toHaveLength(378);
  });

  test("with only letters, asks for the kind, and the answer can be changed", async () => {
    await act().openSheet(file(`,A,B\nA,,"${Ab}"\nB,"${Aa}",`));
    expect(state().sheet).toMatchObject({ kind: null, asked: true, report: null });
    await act().setSheetKind("edge");
    expect(state().sheet).toMatchObject({ kind: "edge", report: { additions: 0 } });
    await act().setSheetKind("corner");
    expect(state().sheet).toMatchObject({ kind: "corner", report: { additions: 2 } });
  });

  test("two for a pair that has some but no main one: the first becomes it", async () => {
    await add(AA_BRACKET);
    await transact(db, "readwrite", ["algorithms"], async (tx) => {
      const store = tx.objectStore("algorithms");
      const [row] = await done<Record<string, unknown>[]>(store.getAll());
      delete row.mainCase;
      store.put({ ...row, isMain: false });
    });
    await act().refresh();
    expect(row("AB").main).toBeNull();
    await act().openSheet(file(small([[], [Aa]])));
    expect(state().sheet!.report).toMatchObject({ several: [], beside: [{ cell: "B3", note: "This becomes the main one, because none was chosen." }] });
    await act().saveSheet();
    expect(row("AB").main!.text).toBe(Aa);
  });

  test("with a title above the headings, says where they must be", async () => {
    await act().openSheet(file(`My corners,,\n${small([["", Ab], [Aa]])}`));
    expect(message()).toContain("The headings must be in row 1. Delete any title or blank rows above them.");
  });

  test("a wrong heading is reported", async () => {
    await act().openSheet(file(small([["", Ab], [Aa]], ["UBL", "UBR", "XYZ"])));
    expect(state().sheet!.report!.headingProblems.join()).toContain('"XYZ" is not a corner sticker or letter');
  });

  test("is checked again when another tab saves the same algorithm", async () => {
    await act().openSheet(file(small([["", Ab], [Aa]])));
    expect(state().sheet!.report!.additions).toBe(2);
    await add(Aa);
    await act().refresh();
    expect(state().sheet!.report).toMatchObject({ additions: 1, alreadySaved: [{ cell: "B3" }] });
  });

  test("saved in another tab meanwhile: only the rest is saved", async () => {
    await act().openSheet(file(small([["", Ab], [Aa]])));
    await add(Aa);
    await act().saveSheet();
    expect(state().sheet!.saved).toBe(1);
    expect(await listAlgorithms(db)).toHaveLength(2);
  });

  test("two taps on Save save once", async () => {
    await act().openSheet(file(small([["", Ab], [Aa]])));
    await Promise.all([act().saveSheet(), act().saveSheet()]);
    expect(await listAlgorithms(db)).toHaveLength(2);
    expect(state().sheet!.saved).toBe(2);
  });

  test.each([
    ["too large", "a".repeat(700_000), "too large to be one sheet. Export only"],
    ["a spreadsheet file", "PK\u0003\u0004abc", "export or download the sheet as CSV"],
    ["a backup", '{"format":"smart-cube-training"}', "use the Backup tab"],
    ["wrongly encoded", "UFR,\uFFFD", "CSV UTF-8"],
    ["empty", " \n", "is empty"],
    ["about something else", "eggs,milk\n2,1", "None of the columns has a heading that is a sticker or letter"],
    ["with semicolons", `;UBL;UBR\nUBL;;${Ab}`, "with commas instead"],
    ["with a broken quote", 'UFR,"UBL\nUBL,', "quote mark"],
  ])("%s: says what to do, and saves nothing", async (_, text, words) => {
    await act().openSheet(file(text));
    expect(state().message?.kind).toBe("problem");
    expect(message()).toContain(words);
    expect(state().sheet).toBeNull();
    expect(state().busy).toBe(false);
  });

  test("a file that cannot be read", async () => {
    const broken = Object.assign(file("x"), { text: () => Promise.reject(new Error("made up")) });
    await act().openSheet(broken);
    expect(message()).toContain("could not be read. Choose it again");
  });

  test("no space left: nothing is saved, the sheet stays, and trying again works", async () => {
    await act().openSheet(file(small([["", Ab], [Aa]])));
    const full = outOfSpace();
    await act().saveSheet();
    expect(message()).toBe("There is no space left to save this. Nothing was changed. Delete files or apps you do not need, then try again.");
    expect(state().sheet!.saved).toBeNull();
    full.mockRestore();
    expect(await listAlgorithms(db)).toEqual([]);
    await act().saveSheet();
    expect(await listAlgorithms(db)).toHaveLength(2);
  });

  test("the kind comes from sticker names, and cells are named as in a spreadsheet", () => {
    expect(sheetKind("UF>x>y,UB\nUR,")).toBe("edge");
    expect(sheetKind(",,ubl\n,,A\nUBR,B,")).toBe("corner");
    expect(sheetKind(",A\nB,")).toBeNull();
    expect(sheetKind("UF,UBL\nUR,")).toBeNull();
    expect([1, 26, 27, 40].map(columnName)).toEqual(["A", "Z", "AA", "AN"]);
  });
});

describe("algorithms", () => {
  test("pairs are in the order of their letters, and unchanged ones stay the same object", async () => {
    const { rows, without } = state().pairs.corner;
    expect([rows.length, without, state().pairs.edge.rows.length]).toEqual([378, 378, 440]);
    expect(rows.slice(0, 3).map(({ letters }) => letters)).toEqual(["AB", "AD", "AE"]);
    expect(await act().addAlgorithm(AB, Aa)).toBe("saved");
    const after = state().pairs.corner;
    expect(after.without).toBe(377);
    expect(after.rows.filter((each, i) => each !== rows[i]).map(({ letters }) => letters)).toEqual(["AB"]);
  });

  test("text is checked for its pair while typing", () => {
    expect(act().checkText(AB, Aa)).toEqual({ ok: true, endsTurned: false });
    expect(act().checkText(AB, AA_TURNED)).toEqual({ ok: true, endsTurned: true });
    expect(act().checkText(AB, Ab)).toEqual({ ok: false, message: "This does BA, not AB. That is the inverse." });
    expect(act().checkText(AB, "[R, U")).toMatchObject({ ok: false, message: expect.stringContaining("never closed") });
  });

  test("the main one can be changed, and deleting it says to choose another", async () => {
    await act().addAlgorithm(AB, Aa);
    await act().addAlgorithm(AB, AA_BRACKET);
    expect(await act().makeMain(row("AB").algorithms[1])).toBe("saved");
    expect(row("AB").main!.text).toBe(AA_BRACKET);
    expect(row("AB").algorithms[0]).toBe(row("AB").main);
    await act().deleteAlgorithm(row("AB").main!);
    expect(row("AB")).toMatchObject({ main: null, algorithms: [{ text: Aa }] });
    expect(message()).toContain("AB has no main algorithm now. Choose one");
  });

  test("a repeat is refused, and one that leaves the cube turned is saved with a warning", async () => {
    await act().addAlgorithm(AB, Aa);
    expect(await act().addAlgorithm(AB, Aa)).toBe("refused");
    expect(message()).toContain("already saved");
    expect(await act().editAlgorithm(row("AB").main!, AA_TURNED)).toBe("saved");
    expect(message()).toContain("turn the cube back");
    expect(act().endsTurned(row("AB").main!)).toBe(true);
  });

  test("changed in another tab: nothing is done, and it is shown as it is now", async () => {
    await act().addAlgorithm(AB, Aa);
    const seen = row("AB").main!;
    const other = new Library(deps());
    await other.actions.refresh();
    await other.actions.editAlgorithm(seen, AA_BRACKET);
    expect(await act().editAlgorithm(seen, AA_TURNED)).toBe("changed");
    expect(message()).toContain("changed in another tab");
    expect(row("AB").main!.text).toBe(AA_BRACKET);
    expect(await act().deleteAlgorithm(seen)).toBe("changed");
    expect(await listAlgorithms(db)).toHaveLength(1);

    await other.actions.deleteAlgorithm(row("AB").main!);
    expect(await act().makeMain(row("AB").main!)).toBe("changed");
    expect(message()).toContain("deleted in another tab");
    expect(row("AB").algorithms).toEqual([]);
  });

  test("ones for another buffer are counted, not shown", async () => {
    await add(Aa);
    await saveSettings(db, { cornerBuffer: "UBL" }, (await readSettings(db)).settings);
    await act().refresh();
    expect(state().pairs.corner).toMatchObject({ buffer: "UBL", elsewhere: 1, without: 378 });
  });
});

describe("trouble with the saved data", () => {
  test("closed by another tab: says to reload, and does nothing more", async () => {
    db.close();
    await act().addAlgorithm(AB, Aa);
    expect(state()).toMatchObject({ status: "closed", trouble: "The connection to the saved data was closed. Reload the page." });
    await act().refresh();
    expect(state().status).toBe("closed");
  });

  test("cannot be read at the start: says why", async () => {
    vi.spyOn(IDBObjectStore.prototype, "getAll").mockImplementation(() => {
      throw new Error("made up");
    });
    await start();
    expect(state()).toMatchObject({ status: "failed", trouble: expect.stringContaining("could not be read") });
  });

  test("a mistake in the app is not hidden", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await act().openSheet(null as unknown as File);
    expect(message()).toContain("Reload the page");
    expect(log).toHaveBeenCalled();
  });
});

describe("settings", () => {
  test("only what was given is saved as a choice", async () => {
    const seen = state().settings.values;
    expect(await act().saveSettings({ hold: { top: "D", front: "F" } }, seen)).toBe("saved");
    expect(state().settings).toMatchObject({ chosen: ["hold"], values: { hold: { top: "D", front: "F" } } });
  });

  test("changed in another tab: not saved, and shown as it is now", async () => {
    const seen = state().settings.values;
    await saveSettings(db, { hold: { top: "D", front: "F" } }, seen);
    expect(await act().saveSettings({ hold: { top: "F", front: "U" } }, seen)).toBe("changed");
    expect(message()).toContain("changed in another tab");
    expect(state().settings.values.hold).toEqual({ top: "D", front: "F" });
  });

  test("letters: every mistake has a message", () => {
    const { lettering } = state().settings.values;
    expect(act().checkLettering(lettering)).toEqual([]);
    const wrong = act().checkLettering({ ...lettering, corner: { ...lettering.corner, UBL: "B", UFL: "" } });
    expect(wrong.sort()).toEqual(["UBR and UBL share the letter B.", "UFL has no letter."]);
  });

  test("a damaged one is named", async () => {
    await transact(db, "readwrite", ["settings"], (tx) => void tx.objectStore("settings").put({ key: "hold", value: "damaged" }));
    await act().refresh();
    expect(state().settings).toMatchObject({ damaged: ["hold"], chosen: [] });
  });
});

describe("backups", () => {
  async function fill() {
    await act().saveSettings({ hold: { top: "D", front: "F" } }, state().settings.values);
    await act().addAlgorithm(AB, Aa);
    await act().addAlgorithm(AB, AA_BRACKET);
    await act().addAlgorithm(BA, Ab);
    await addAlgorithm(db, cube, fromCube(AB, Aa));
    const session = await startSession(db, newSession());
    await addAttempt(db, newAttempt(session.id));
    await act().refresh();
  }
  const everything = async () => (await exportTraining(db, cube)).json;
  async function clear() {
    freshBrowser();
    db = await open("one");
    storage = new FakeStorage();
    await start();
  }

  test("saved, everything lost, loaded again: the same data", async () => {
    await fill();
    const before = await everything();
    await act().saveBackup();
    expect(files).toEqual([{ name: "smart-cube-backup-2026-01-31-0905.json", type: "application/json", text: before }]);
    await clear();
    await act().openBackup(file(files[0].text, "b.json"));
    expect(state().backup.load).toMatchObject({
      has: { algorithms: 4, sessions: 1, attempts: 1 }, here: { algorithms: 0 }, merge: { added: { algorithms: 4 } }, loaded: null,
    });
    expect(await listAlgorithms(db)).toHaveLength(0);
    await act().loadBackup("merge");
    expect(await everything()).toBe(before);
    expect(state().backup).toMatchObject({ load: { loaded: "merge" }, upToDate: true, lastAt: null, due: false });
  });

  test("counts as done only once the user says that the file arrived", async () => {
    await fill();
    await act().saveBackup();
    expect(state().backup).toMatchObject({ saved: { what: "backup", seen: false }, lastAt: null, upToDate: false });
    act().confirmFile();
    expect(state().backup).toMatchObject({ saved: { seen: true }, lastAt: now.toISOString(), upToDate: true });
    await act().deleteAlgorithm(row("BA").main!);
    expect(state().backup.upToDate).toBe(false);
    await start();
    expect(state().backup.lastAt).toBe(now.toISOString());
  });

  test("a merge says first what it will do, and then does that", async () => {
    await fill();
    await act().saveBackup();
    await act().makeMain(row("AB").algorithms[1]);
    await act().deleteAlgorithm(row("BA").main!);
    const before = await everything();
    await act().openBackup(file(files[0].text, "b.json"));
    const { load } = state().backup;
    expect(load!.merge).toMatchObject({ added: { algorithms: 1 }, kept: { algorithms: 2 }, mainsKept: ["AB"], settingsKept: [] });
    expect(await everything()).toBe(before);
    await act().loadBackup("merge");
    expect(state().backup.load).toEqual({ ...load, loaded: "merge" });
    expect(row("BA").algorithms).toHaveLength(1);
  });

  test("a replace leaves only what is in the file", async () => {
    await fill();
    const before = await everything();
    await act().saveBackup();
    await act().deleteAlgorithm(row("BA").main!);
    await act().saveSettings({ cornerBuffer: "UBL" }, state().settings.values);
    await act().openBackup(file(files[0].text, "b.json"));
    await act().loadBackup("replace");
    expect(await everything()).toBe(before);
    expect(state().settings.chosen).toEqual(["hold"]);
  });

  test("if another tab changes the data after the preview, nothing is loaded and the preview is new", async () => {
    await fill();
    await act().saveBackup();
    await act().openBackup(file(files[0].text, "b.json"));
    await add(AA_TURNED);
    await act().loadBackup("replace");
    expect(message()).toContain("changed in another tab, so nothing was loaded");
    expect(state().backup.load).toMatchObject({ here: { algorithms: 5 }, loaded: null });
    expect(await listAlgorithms(db)).toHaveLength(5);
  });

  test.each([
    ["not ours", "{}", "This is not a backup from this app."],
    ["not JSON", "UBL,UBR", "damaged or is not JSON"],
    ["newer", '{"format":"smart-cube-training","version":3}', "only read version 2 or older"],
  ])("%s: refused, with what to do", async (_, text, words) => {
    await fill();
    const before = await everything();
    await act().openBackup(file(text, "b.json"));
    expect(message()).toContain(words);
    expect(message()).toContain("Nothing was changed. Choose the .json file");
    expect(state().backup.load).toBeNull();
    expect(await everything()).toBe(before);
  });

  test("with damaged records: the first is named and the rest are counted", async () => {
    await fill();
    const data = JSON.parse(await everything());
    data.algorithms.push({}, {});
    await act().openBackup(file(JSON.stringify(data), "b.json"));
    expect(message()).toContain('Algorithm 5 is damaged. There is 1 more problem. Nothing was changed.');
  });

  test("too large is refused without reading it", async () => {
    const big = file("{}", "b.json");
    Object.defineProperty(big, "size", { value: MAX_FILE_LENGTH * 3 + 1 });
    const read = vi.spyOn(big, "text");
    await act().openBackup(big);
    expect(message()).toContain("too large to be a backup");
    expect(read).not.toHaveBeenCalled();
  });

  test("no space left while loading: everything stays as it was", async () => {
    await fill();
    await act().saveBackup();
    await clear();
    const full = outOfSpace();
    await act().openBackup(file(files[0].text, "b.json"));
    expect(message()).toContain("no space left");
    full.mockRestore();
    await act().openBackup(file(files[0].text, "b.json"));
    outOfSpace();
    await act().loadBackup("replace");
    expect(message()).toContain("no space left");
    expect(state().backup.load!.loaded).toBeNull();
  });

  test("damaged data is left out of a file, and named", async () => {
    await fill();
    await transact(db, "readwrite", ["attempts"], (tx) => void tx.objectStore("attempts").put({ id: "damaged" }));
    await act().saveBackup();
    expect(state().backup.saved!.problems).toHaveLength(1);
    await act().saveAttempts();
    expect(state().backup.saved).toMatchObject({ what: "attempts", name: "smart-cube-attempts-2026-01-31-0905.csv", seen: false });
    expect(state().backup.saved!.problems).toHaveLength(1);
    expect(files[1].type).toBe("text/csv");
    // A table is no backup.
    act().confirmFile();
    expect(state().backup.lastAt).toBeNull();
  });

  test("marking a built-in one as his own is a change, so the backup is not up to date", async () => {
    await putBackBuiltIn(db, { kind: "corner", case: AB, text: Aa });
    await act().refresh();
    await act().saveBackup();
    act().confirmFile();
    expect(state().backup.upToDate).toBe(true);
    await act().openSheet(file(small([[], [Aa]])));
    expect(state().sheet!.report).toMatchObject({ additions: 0, builtIn: [{ letters: "AB", text: Aa }], alreadySaved: [] });
    await act().saveSheet();
    expect(state().sheet).toMatchObject({ saved: 1, marked: 1 });
    expect(state().backup.upToDate).toBe(false);
    expect(row("AB").main).toMatchObject({ source: "sheet", isMain: true });
  });

  test("one that left something out does not count as complete, also after a reload, but brings no reminder", async () => {
    await act().openSheet(file(madeUpSheet(cube, "corner")));
    await act().saveSheet();
    await transact(db, "readwrite", ["attempts"], (tx) => void tx.objectStore("attempts").put({ id: "damaged" }));
    await act().saveBackup();
    act().confirmFile();
    expect(state().backup).toMatchObject({ lastAt: now.toISOString(), upToDate: false, due: false });
    now = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    await start();
    expect(state().backup).toMatchObject({ upToDate: false, due: false });
    // Once the damaged one is gone, the next is complete.
    await transact(db, "readwrite", ["attempts"], (tx) => void tx.objectStore("attempts").delete("damaged"));
    await act().saveBackup();
    act().confirmFile();
    expect(state().backup.upToDate).toBe(true);
  });

  test("after loading one, the first change brings no reminder for a week, and then it is not said that there is none", async () => {
    await act().openSheet(file(madeUpSheet(cube, "corner")));
    await act().saveSheet();
    await act().saveBackup();
    for (const mode of ["merge", "replace"] as const) {
      await clear();
      await act().openBackup(file(files[0].text, "b.json"));
      await act().loadBackup(mode);
      expect(state().backup).toMatchObject({ upToDate: true, fromFile: true, due: false });
      await act().deleteAlgorithm(row("AB").main!);
      expect(state().backup).toMatchObject({ upToDate: false, fromFile: true, lastAt: null, due: false });
      now = new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000);
      await start();
      expect(state().backup).toMatchObject({ fromFile: true, due: true });
    }
    await act().saveBackup();
    act().confirmFile();
    expect(state().backup.fromFile).toBe(false);
  });

  test("what is wrong with a file is said in words, with the pair's letters", async () => {
    await fill();
    const good = await everything();
    const said = async (change: (data: any) => void) => {
      const data = JSON.parse(good);
      change(data);
      await act().openBackup(file(JSON.stringify(data), "b.json"));
      return message()!.split(" Nothing was changed.")[0];
    };
    const at = (data: any, name: string) => data.algorithms.findIndex((each: any) => each.case === name && each.source === "typed");
    const index = at(JSON.parse(good), BA);
    expect(await said((data) => (data.algorithms[index].text = Aa))).toBe(`Algorithm ${index + 1} does AB, not BA.`);
    expect(await said((data) => (data.algorithms[index].text = "R U"))).toBe(`Algorithm ${index + 1} does something else than BA.`);
    expect(await said((data) => (data.algorithms[index].text = "R Q"))).toBe(`Algorithm ${index + 1} cannot be read: "Q" is not a move this app knows.`);
    expect(await said((data) => (data.attempts[0].recallMs = "1"))).toBe("Attempt 1 is damaged.");
    expect(await said((data) => (data.sessions[0].trainer = 1))).toBe("Practice session 1 is damaged. There is 1 more problem.");
    expect(await said((data) => (data.settings.hold = 1))).toBe("The solving orientation is damaged.");
    expect(await said((data) => delete data.attempts)).toBe("This backup is damaged or not complete.");
    expect(await said((data) => data.algorithms.push({ ...data.algorithms[index], id: crypto.randomUUID() }))).toBe("BA has two main algorithms.");
    expect(await said((data) => (data.attempts[0].sessionId = crypto.randomUUID()))).toBe("An attempt belongs to a practice session that is damaged or missing.");
  });

  test("reminds once there is enough to lose, and at most once a week", async () => {
    await act().addAlgorithm(AB, Aa);
    expect(state().backup.due).toBe(false);
    await act().openSheet(file(madeUpSheet(cube, "corner")));
    await act().saveSheet();
    expect(state().backup.due).toBe(true);
    act().remindLater();
    expect(state().backup.due).toBe(false);
    const days = (count: number) => (now = new Date(now.getTime() + count * 24 * 60 * 60 * 1000));
    days(6);
    await start();
    expect(state().backup.due).toBe(false);
    days(2);
    await start();
    expect(state().backup.due).toBe(true);
    await act().saveBackup();
    act().confirmFile();
    days(30);
    await start();
    expect(state().backup.due).toBe(false);
    await act().deleteAlgorithm(row("AB").main!);
    expect(state().backup.due).toBe(true);
  });

  test("works without its note, and with a damaged one", async () => {
    storage.setItem(BACKUP_KEY, "damaged");
    await start();
    expect(state().backup.lastAt).toBeNull();
    storage.setItem = () => {
      throw new Error("made up");
    };
    await act().saveBackup();
    act().confirmFile();
    expect(state().backup.upToDate).toBe(true);
  });

  test("asks the browser to keep the data once, after the first save", async () => {
    expect(keeps).not.toHaveBeenCalled();
    keeps.mockResolvedValue(false);
    await act().addAlgorithm(AB, Aa);
    await act().addAlgorithm(BA, Ab);
    expect(keeps).toHaveBeenCalledTimes(1);
    expect(state().backup.keeps).toBe(false);
  });
});
