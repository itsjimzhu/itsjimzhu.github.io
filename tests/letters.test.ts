// The ways to show pairs: Speffz, the owner's letters, and sticker names. Everything saved here is synthetic.
import { describe, expect, test, vi } from "vitest";
import { SCHEMES, pairLetters, readLettering, schemeName, type LetteringScheme, type SchemeName } from "../src/algs/lettering";
import { checkSheet } from "../src/algs/sheet";
import { sticker, stickerName } from "../src/algs/stickers";
import { Library } from "../src/app/library/controller";
import { sayPairs } from "../src/app/practice/speech";
import { invertMove } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState } from "../src/cube/state";
import { findPairs as pairsIn } from "../src/solves/pairs";
import { loadBuiltIn } from "../src/storage/builtIn";
import { pairOf } from "../src/storage/cases";
import { addAttempt, startSession } from "../src/storage/history";
import { readSettings, saveSettings } from "../src/storage/settings";
import { exportTraining, readTrainingFile } from "../src/storage/transfer";
import { findPairs } from "../src/ui/library/search";
import { FakeStorage } from "./fake-browser";
import { turnsOf } from "./learn-helpers";
import { practiceKit } from "./practice-kit";
import { AB, Aa, Ab, BA, freshBrowser, newAttempt, newSession, open } from "./storage-helpers";

const cube = await loadCube();
const ALL = ["speffz", "names", "usual"] as const satisfies SchemeName[];
const A_TO_X = [..."ABCDEFGHIJKLMNOPQRSTUVWX"];
const lettering = (scheme: LetteringScheme) => {
  const result = readLettering(scheme);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.lettering;
};
const choose = async (db: IDBDatabase, name: SchemeName) => {
  const { settings } = await readSettings(db);
  expect(await saveSettings(db, { lettering: SCHEMES[name] }, settings)).toMatchObject({ ok: true });
};
const shown = (name: string, scheme: SchemeName) => pairLetters(lettering(SCHEMES[scheme]), pairOf(name)!);

describe("the schemes", () => {
  /** The faces around each one, clockwise from the top. D is seen after x2. */
  const AROUND: Record<string, string> = { U: "BRFL", L: "UFDB", F: "URDL", R: "UBDF", B: "ULDR", D: "FRBL" };
  const inOrder = (faces: string, kind: "edge" | "corner") =>
    [...faces].flatMap((face) => [0, 1, 2, 3].map((i) => stickerName(sticker(face + (kind === "corner" ? AROUND[face][(i + 3) % 4] : "") + AROUND[face][i]))));

  test.each([["speffz", "ULFRBD"], ["usual", "UFRBLD"]] as const)("%s: A to X, clockwise on each face from its upper left, faces %s", (name, faces) => {
    const { letterOf } = lettering(SCHEMES[name]);
    for (const kind of ["edge", "corner"] as const) expect(inOrder(faces, kind).map(letterOf)).toEqual(A_TO_X);
  });

  test("Speffz has the letters that its page lists", () => {
    const { letterOf } = lettering(SCHEMES.speffz);
    expect("UB UR UF UL LU LF LD LB FU FR FD FL RU RB RD RF BU BL BD BR DF DR DB DL".split(" ").map(letterOf)).toEqual(A_TO_X);
    expect("UBL LBU FLU RFU BRU DLF".split(" ").map(letterOf)).toEqual([..."AEIMQU"]);
  });

  test("each is recognised, one changed letter makes it the user's own, and names cannot be mixed with letters", () => {
    for (const name of ALL) expect(schemeName(SCHEMES[name])).toBe(name);
    const { usual } = SCHEMES;
    expect(schemeName({ ...usual, edge: { ...usual.edge, UB: "?" } })).toBeNull();
    expect(readLettering({ ...usual, edge: { ...usual.edge, UB: "UB" } })).toMatchObject({ ok: false, problems: [{ code: "not-one-character" }] });
  });
});

test("a round with each, and switching changes nothing else that is saved", async () => {
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(readonly text: string) {} });
  const kit = await practiceKit();
  const said: string[] = [];
  sayPairs(kit.practice, { cancel: () => {}, speak: ({ text }: { text: string }) => void said.push(text) } as unknown as SpeechSynthesis);
  kit.practice.actions.setOptions({ sayPairs: true });
  for (const [i, name] of ALL.entries()) {
    const before = await kit.saved();
    await choose(kit.db, name);
    kit.practice.actions.refresh();
    expect(await kit.saved()).toEqual(before);
    kit.practice.actions.start();
    await kit.pass(20);
    const { letters } = kit.drill.prompt!;
    expect(letters).toBe(shown(kit.asked, name));
    expect(letters).toMatch(name === "names" ? /^[UDFBLR]{3}-[UDFBLR]{3}$/ : /^[A-X]{2}$/);
    expect(said.at(-1)).toBe(name === "names" ? letters.split("-").map((each) => [...each].join(" ")).join(", ") : [...letters].join(", "));
    const done = await kit.right();
    expect(kit.feedback()).toMatchObject({ kind: "correct", letters: shown(done, name) });
    kit.practice.actions.finish();
    await kit.pass(3000);
    expect((await kit.saved()).attempts).toHaveLength(i + 1);
    kit.practice.actions.toSetup();
  }
  vi.unstubAllGlobals();
});

test("a solve with each", async () => {
  const hold = { top: "U", front: "L" } as const;
  const set = await loadBuiltIn();
  const names = ["UFR>DFR>LDB", "UFR>UBR>DFL", "UF>LU>DR"];
  const turns = names.flatMap((name) => turnsOf(set.find((each) => each.case === name)!.text, hold));
  const start = applyMoves(solvedState(cube), turns.map(invertMove).reverse());
  const read = (name: SchemeName) =>
    pairsIn(cube, { start, turns, moveMs: turns.map((_, i) => i * 100) }, { edgeBuffer: "UF", cornerBuffer: "UFR", hold, lettering: lettering(SCHEMES[name]) }).map(({ letters }) => letters);
  expect(read("usual")).toEqual(["VT", "BU", "QV"]);
  expect(read("speffz")).toEqual(["VH", "BU", "EV"]);
  expect(read("names")).toEqual(["DFR-LDB", "UBR-DFL", "LU-DR"]);
});

describe("a sheet", () => {
  const statuses = (csv: string, name: SchemeName) => {
    const result = checkSheet(cube, csv, { buffer: "UFR", lettering: lettering(SCHEMES[name]) });
    return result.ok ? [result.report.cells.filter(({ text }) => text).map((cell) => cell.result.status), result.report.headingProblems] : result.message;
  };
  const letters = `,A,B\nA,,"${Ab}"\nB,"${Aa}",`;
  const names = `,ULB,UBR\nUBL,,"${Ab}"\nUBR,"${Aa}",`;
  const both = `UFR>x>y,,UBL,UBR\n,,A,B\nUBL,A,,"${Ab}"\nUBR,B,"${Aa}",`;

  test("with names, letters or both, for each choice", () => {
    for (const name of ALL) for (const csv of [names, both]) expect(statuses(csv, name)).toEqual([["right", "right"], []]);
    for (const name of ["speffz", "usual"] as const) expect(statuses(letters, name)).toEqual([["right", "right"], []]);
    expect(statuses(letters, "names")).toMatch(/choose those letters under Settings first\.$/);
  });
});

test("finding a pair by sticker names, also half typed or with the faces in another order", async () => {
  const row = (name: string) => ({ case: name, letters: shown(name, "names"), first: "", second: "", algorithms: [], main: null });
  const list = { buffer: "UFR", rows: [row(AB), row(BA), row("UFR>LUB>DBL")], without: 3, elsewhere: 0 };
  const find = (typed: string) => {
    const { rows, why } = findPairs(list, "corner", SCHEMES.names, typed, false);
    return why ?? rows.map(({ letters }) => letters);
  };
  expect(find("ub")).toEqual(["UBL-UBR", "UBR-UBL"]);
  for (const typed of ["ubl-ubr", "UBL UBR", "ulbub", "ublu"]) expect(find(typed)).toEqual(["UBL-UBR"]);
  expect(find("lbu-dlb")).toEqual(["LUB-DBL"]);
  expect(find("xyz")).toBe("No corner sticker is called XYZ.");
  expect(find("ubl-ufr")).toContain("UFR is on your buffer");
  expect(find("ubl-bul")).toContain("on the same piece");
  expect(find("ubl-ubr-u")).toContain("two stickers");
});

test("switching there and back keeps the review dates, and a backup has the choice", async () => {
  freshBrowser();
  const db = await open("one");
  const now = new Date("2026-01-31T12:00:00.000Z");
  const library = new Library({
    db, cube, now: () => now, storage: () => new FakeStorage() as unknown as Storage, saveFile: () => {}, askToKeepData: async () => true, reload: () => {}, pause: async () => {}, builtIn: false,
  });
  await library.actions.refresh();
  await library.actions.addAlgorithm(AB, Aa);
  const session = await startSession(db, { ...newSession(), cube: "bluetooth" });
  await addAttempt(db, { ...newAttempt(session.id), algorithmId: library.getState().pairs.corner.rows[0].main!.id });
  const review = () => library.actions.nextReview(library.getState().pairs.corner.rows.find((each) => each.case === AB)!);
  const first = await review();
  expect(first).toMatchObject({ kind: "later" });
  for (const name of [...ALL, ...ALL]) {
    const { values } = library.getState().settings;
    expect(await library.actions.saveSettings({ lettering: SCHEMES[name] }, values)).toBe("saved");
    expect(library.getState().pairs.corner.rows.find((each) => each.case === AB)!.letters).toBe(shown(AB, name));
    expect(await review()).toEqual(first);
    const file = readTrainingFile(cube, (await exportTraining(db, cube)).json);
    expect(file.ok && schemeName(file.training.settings.lettering)).toBe(name);
  }
});
