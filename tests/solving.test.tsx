// @vitest-environment jsdom
// Timed solves on the home page, in the whole app with the real solver. The cube, its address and the solves are made up.
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Hold } from "../src/algs/hold";
import { SCHEMES } from "../src/algs/lettering";
import { stickersAsHeld, turnAsHeld, turnAsReported } from "../src/algs/view";
import { App } from "../src/app/App";
import { KIND_KEY } from "../src/app/solving/controller";
import { TAB_KEY } from "../src/app/TimerPage";
import { invertMove, type QuarterTurn } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState, toFacelets } from "../src/cube/state";
import * as scrambles from "../src/solves/scramble";
import { listAlgorithms } from "../src/storage/algorithms";
import { loadBuiltIn } from "../src/storage/builtIn";
import { openDatabase, transact, done } from "../src/storage/database";
import { addAttempt, addSolve, startSession } from "../src/storage/history";
import { DEFAULT_SETTINGS, readSettings, saveSettings } from "../src/storage/settings";
import type { SavedSolve } from "../src/storage/types";
import { ANGLE_KEY } from "../src/ui/timer/LiveCube";
import { FakeBluetooth } from "./fake-browser";
import { FAKE_MAC, FakeGanCube } from "./fake-gan-cube";
import { turnsOf } from "./learn-helpers";
import { answerQuestions, newAttempt, newSession, newSolve } from "./storage-helpers";

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });

const HIS: Hold = { top: "U", front: "L" };
const puzzle = await loadCube();
const set = await loadBuiltIn();
const PAIRS = [["UFR>DFR>LDB", "VT"], ["UFR>UBR>DFL", "BU"]] as const;
const algs = PAIRS.map(([name]) => turnsOf(set.find((each) => each.case === name)!.text, HIS));
const target = applyMoves(solvedState(puzzle), algs.flat().map(invertMove).reverse());

const withData = async <T,>(use: (db: IDBDatabase) => Promise<T>): Promise<T> => {
  const db = await openDatabase();
  try {
    return await use(db);
  } finally {
    db.close();
  }
};

let cube: FakeGanCube;
beforeEach(async () => {
  history.pushState(null, "", "/");
  localStorage.clear();
  localStorage.setItem(KIND_KEY, "corners");
  globalThis.indexedDB = new IDBFactory();
  // He has answered the first questions, so he is not asked.
  await withData(answerQuestions);
  cube = new FakeGanCube(4, puzzle, { canListen: false });
  cube.connectMs = 5;
  cube.now = () => performance.now();
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value: Object.assign(new FakeBluetooth(async () => cube.device), { getAvailability: async () => true }) });
  vi.spyOn(scrambles, "randomTarget").mockReturnValue(target);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "bluetooth");
});

const words = () => document.querySelector("main")!.textContent!;
const number = () => document.querySelector(".timer-number")?.textContent ?? "";
const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const saved = async () => {
  const db = await openDatabase();
  const solves = await transact(db, "readonly", ["solves"], (tx) => done<SavedSolve[]>(tx.objectStore("solves").getAll()));
  db.close();
  return solves;
};
/** Two within half a second count as one. */
async function space() {
  await pause(550);
  fireEvent.keyDown(document.body, { key: " " });
  fireEvent.keyUp(document.body, { key: " " });
  await pause(20);
}
const turn = async (move: QuarterTurn, gap = 10) => {
  act(() => cube.turn(move));
  await pause(gap);
};
/** What the screen says to turn next. */
const next = () => turnAsReported(number()[0] + (number().endsWith("'") ? "'" : "") as QuarterTurn, HIS);

async function connected(then = "Next turn") {
  render(<StrictMode><App /></StrictMode>);
  await waitFor(() => expect(words()).toMatch(/^Connect cube.*orange in front/));
  fireEvent.click(screen.getAllByRole("button", { name: "Connect cube" })[0]);
  // No address is saved yet, so it is already open.
  await screen.findByRole("textbox", { name: "MAC address" });
  expect(screen.getByText("Where to find it").closest("details")!.open).toBe(true);
  fireEvent.change(await screen.findByRole("textbox", { name: "MAC address" }), { target: { value: FAKE_MAC } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  await waitFor(() => expect(words()).toContain(then));
}
async function scrambled() {
  while (!words().includes("Tap or press space")) await turn(next());
}

test("a corners-only solve: a wrong turn in the scramble, space, the pairs, and the saved record", async () => {
  await connected();
  expect(screen.getByRole("button", { name: "Corners" }).getAttribute("aria-pressed")).toBe("true");
  // Nothing to start yet.
  await space();
  expect(words()).toContain("Next turn");
  const wrong = next()[0] === "R" ? "L" : "R";
  await turn(wrong);
  expect(words()).toContain("Wrong turn. Take it back.");
  expect(next()).toBe(`${wrong}'`);
  await scrambled();
  expect(cube.facelets).toBe(toFacelets(target));

  await space();
  expect(words()).toMatch(/MemoStop$/);
  expect(location.hash).toBe("#solve");
  expect(screen.queryByRole("button", { name: "Menu" })).toBeNull();
  await space();
  expect(words()).toMatch(/MemoStop$/);
  for (const [i, alg] of algs.entries()) {
    if (i > 0) await pause(700);
    for (const move of alg) await turn(move);
    if (i === 0) {
      expect(words()).toMatch(/SolveStop$/);
      await space();
      expect(words()).toMatch(/SolveStop$/);
    }
  }
  await waitFor(() => expect(words()).toContain("next scramble"));
  await waitFor(() => expect(location.hash).toBe(""));
  const rows = [...document.querySelectorAll("tbody tr")].map((row) => [...row.children].map((cell) => cell.textContent!));
  expect(rows.map(([letters]) => letters)).toEqual(PAIRS.map(([, letters]) => letters));
  expect(rows[0][1]).toBe("–");
  expect(Number(rows[1][1])).toBeGreaterThan(0.69);
  await waitFor(async () => expect(await saved()).toHaveLength(1));
  const [solve] = await saved();
  expect(solve).toMatchObject({ kind: "corners", outcome: "solved", cube: "bluetooth", startFacelets: toFacelets(target), moves: algs.flat(), memoTiming: "host", moveTiming: "device" });
  expect(number()).toBe(((Math.round(solve.memoMs! / 10) + Math.round(solve.solveMs! / 10)) / 100).toFixed(2));

  await space();
  await waitFor(() => expect(words()).toContain("Next turn"));
});

test.each([
  ["Escape", () => fireEvent.keyDown(window, { key: "Escape" })],
  ["Stop", () => fireEvent.click(screen.getByRole("button", { name: "Stop" }))],
  ["back", () => history.back()],
])("giving up by %s: a DNF with the pairs that were done, also in the memo", async (_, giveUp) => {
  await connected();
  await scrambled();
  await space();
  // A memo so short that the cube has not confirmed the scramble yet would not count.
  await pause(300);
  for (const move of [...algs[0], ...algs[1].slice(0, 3)]) await turn(move);
  giveUp();
  await waitFor(() => expect(number()).toBe("DNF"));
  expect([...document.querySelectorAll("tbody td:first-child")].map((each) => each.textContent)).toEqual([PAIRS[0][1], "Other"]);
  expect(words()).toContain(`Pair 2 went wrong. ${PAIRS[1][1]} would have solved it.`);
  await waitFor(async () => expect(await saved()).toMatchObject([{ outcome: "given-up", moves: { length: algs[0].length + 3 } }]));
  await waitFor(() => expect(location.hash).toBe(""));

  await space();
  await waitFor(() => expect(words()).toContain("Next turn"));
  await scrambled();
  await space();
  giveUp();
  await waitFor(() => expect(number()).toBe("DNF"));
  await waitFor(async () => expect((await saved()).filter(({ moves }) => moves.length === 0)).toMatchObject([{ outcome: "given-up", solveMs: null }]));
});

test("a new algorithm is offered, and saved once beside the others; a known one is not offered", async () => {
  await connected();
  await scrambled();
  await space();
  await pause(300);
  // The second pair with the opposite pair's algorithm backwards, which nobody has saved.
  const opposite = turnsOf(set.find((each) => each.case === "UFR>DFL>UBR")!.text, HIS);
  for (const move of [...algs[0], ...opposite.map(invertMove).reverse()]) await turn(move as QuarterTurn);
  const save = await screen.findByRole("button", { name: "Save for BU" });
  await waitFor(() => expect(save).toHaveProperty("disabled", false));
  expect(screen.queryByRole("button", { name: "Save for VT" })).toBeNull();
  const offer = save.closest("tr")!;
  expect(offer.textContent).toMatch(/^New for BU, \d\.\d\d\[.+\]Save$/);
  const notation = offer.querySelector("span")!.textContent;
  await pause(550);
  // Beside the button is not a tap for the next scramble.
  fireEvent.click(offer);
  fireEvent.click(save);
  fireEvent.click(save);
  await waitFor(() => expect(offer.textContent).toMatch(/^✓ Saved for BU/));
  expect(screen.queryByRole("button", { name: "Save for BU" })).toBeNull();
  const db = await openDatabase();
  const all = await listAlgorithms(db);
  db.close();
  expect(all).toHaveLength(set.length + 1);
  expect(all.filter((each) => each.case === "UFR>UBR>DFL").map(({ source, isMain, text }) => ({ source, isMain, text })).sort((a, b) => Number(b.isMain) - Number(a.isMain))).toEqual([
    { source: "built-in", isMain: true, text: set.find((each) => each.case === "UFR>UBR>DFL")!.text },
    { source: "cube", isMain: false, text: notation },
  ]);
});

test("with the cube connection open, space presses the button that has the focus, and starts nothing behind it on either tab", async () => {
  await connected();
  await scrambled();
  const user = userEvent.setup();
  const button = (name: string) => screen.getByRole("button", { name });
  const dialog = () => screen.queryByRole("dialog", { name: "Your cube" });
  /** With real key presses, which also press the button that has the focus. */
  const press = async () => {
    await pause(550);
    await user.keyboard(" ");
    await pause(50);
  };
  const open = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "✓ Cube connected" }));
    expect(document.activeElement).toBe(button("Close"));
  };
  for (const tab of ["Solve", "Alg training"]) {
    fireEvent.click(button(tab));
    await screen.findByText("Tap or press space");
    await open();
    await press();
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(location.hash).toBe(""));
    expect(screen.getByText("Tap or press space")).toBeTruthy();
  }
  await open();
  button("Disconnect").focus();
  await press();
  await waitFor(() => expect(cube.gatt.connected).toBe(false));
  expect([location.hash, dialog() !== null]).toEqual(["#cube", true]);
  fireEvent.click(button("Close"));
  await waitFor(() => expect(location.hash).toBe(""));
  expect(screen.getByText("Tap or press space")).toBeTruthy();
});

const GREEN: Hold = { top: "U", front: "F" };
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const change = () => press("Change the solving orientation");
const scramble = () => [...document.querySelectorAll(".timer-turns > li")].map((each) => each.textContent!);
const dragBy = (x: number, y: number) => {
  const stage = document.querySelector(".cube-3d-stage")!;
  fireEvent.pointerDown(stage, { clientX: 200, clientY: 200, buttons: 1, pointerId: 1 });
  for (let i = 1; i <= 4; i++) fireEvent.pointerMove(stage, { clientX: 200 + (x * i) / 4, clientY: 200 + (y * i) / 4, buttons: 1, pointerId: 1 });
  fireEvent.pointerUp(stage, { pointerId: 1 });
};
const chosen = () => withData(async (db) => { const { saved, settings } = await readSettings(db); return saved.includes("hold") ? settings.hold : null; });

test("a first visit: the question comes before the scramble, once, and Cancel saves nothing", async () => {
  globalThis.indexedDB = new IDBFactory();
  await connected("Is this your solving orientation?");
  expect(words()).toContain("White on top, orange in front");
  expect(scramble()).toEqual([]);
  await space();
  press("Change");
  // To the left, so that green comes from the right to the front.
  dragBy(-100, 0);
  expect(words()).toContain("White on top, green in front");
  press("Cancel");
  expect(words()).toContain("White on top, orange in front");
  expect(await chosen()).toBeNull();
  press("Yes");
  // Then the letters. Nothing is marked, and nothing is saved before both are answered.
  expect(words()).toMatch(/^Which letters do you use\?/);
  expect(document.querySelector(".letters-choice [aria-pressed='true']")).toBeNull();
  expect(await chosen()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Speffz/ }));
  // Then the buffers, with the letters he just chose. The usual ones are marked, and Continue confirms them.
  expect(words()).toMatch(/^Which buffers do you use\?/);
  expect([shownBuffer("Corner"), shownBuffer("Edge")]).toEqual(["UFR (C)", "UF (C)"]);
  expect(words()).not.toContain("built-in");
  expect([await chosen(), await buffers()]).toEqual([null, null]);
  press("Continue");
  await waitFor(() => expect(words()).toMatch(/^Scramble with White on top, orange in front.*Next turn$/));
  expect(await chosen()).toEqual(HIS);
  expect([await lettering(), await buffers()]).toEqual([SCHEMES.speffz, ["UFR", "UF"]]);
  // Not in alg training either, and not after a reload.
  press("Alg training");
  await screen.findByRole("group", { name: "Corners or edges" });
  expect(screen.queryByText(/Is this right/)).toBeNull();
  press("Solve");
  await waitFor(() => expect(words()).toContain("Next turn"));
  cleanup();
  render(<StrictMode><App /></StrictMode>);
  await waitFor(() => expect(words()).toMatch(/^Connect cubeSolving orientation White on top/));
});

test("a first visit without a cube: after a change of the orientation the letters and buffers are asked too", async () => {
  globalThis.indexedDB = new IDBFactory();
  render(<StrictMode><App /></StrictMode>);
  await waitFor(() => expect(words()).toMatch(/^Connect cube.*orange in front/));
  change();
  dragBy(-100, 0);
  press("Use this");
  expect(words()).toMatch(/^Which letters do you use\?/);
  fireEvent.click(screen.getByRole("button", { name: /^Sticker names/ }));
  expect(shownBuffer("Edge")).toBe("UF");
  press("Continue");
  await waitFor(() => expect(words()).toMatch(/^Connect cube.*green in front/));
  expect(await chosen()).toEqual(GREEN);
  expect(await lettering()).toEqual(SCHEMES.names);
});

/** The field for it in the question, and what is marked in it. */
const bufferField = (kind: string) => screen.getByRole<HTMLSelectElement>("combobox", { name: `${kind} buffer` });
const shownBuffer = (kind: string) => bufferField(kind).selectedOptions[0].textContent;
const buffers = () => withData(async (db) => { const { saved, settings } = await readSettings(db); return saved.includes("edgeBuffer") && saved.includes("cornerBuffer") ? [settings.cornerBuffer, settings.edgeBuffer] : null; });
const lettering = () => withData(async (db) => { const { saved, settings } = await readSettings(db); return saved.includes("lettering") ? settings.lettering : null; });
const setup = () => screen.findByRole("group", { name: "Corners or edges" });

test("starting in alg training: the questions come there, the pairs have those letters, and Solve asks nothing", async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.setItem(TAB_KEY, "algs");
  render(<StrictMode><App /></StrictMode>);
  await screen.findByText("Is this your solving orientation?");
  await space();
  press("Yes");
  expect(words()).toMatch(/^Which letters do you use\?/);
  expect([await chosen(), await lettering()]).toEqual([null, null]);
  fireEvent.click(screen.getByRole("button", { name: /^Speffz/ }));
  press("Continue");
  await setup();
  expect([await chosen(), await lettering()]).toEqual([HIS, SCHEMES.speffz]);
  // UBL and LUB are one piece: A and E in Speffz, but A and Q in the default letters.
  press("By hand");
  const pairs = within(screen.getByRole("group", { name: "Pairs with A" }));
  expect([pairs.queryByRole("button", { name: "AE" }), pairs.queryByRole("button", { name: "AQ" }) !== null]).toEqual([null, true]);
  cleanup();
  localStorage.setItem(TAB_KEY, "solve");
  await connected();
});

test("another edge buffer: the question says what the built-in algorithms are for, and so does alg training", async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.setItem(TAB_KEY, "algs");
  render(<StrictMode><App /></StrictMode>);
  await screen.findByText("Is this your solving orientation?");
  press("Yes");
  fireEvent.click(screen.getByRole("button", { name: /^Speffz/ }));
  fireEvent.change(bufferField("Edge"), { target: { value: "DF" } });
  expect(screen.getByText("The built-in algorithms are for UFR and UF. Timed solves work with any buffer. For Alg training, import or add your own for DF.")).toBeTruthy();
  press("Continue");
  await setup();
  expect(await buffers()).toEqual(["UFR", "DF"]);
  // Only those for his buffers were put in.
  expect((await withData(listAlgorithms)).length).toBe(set.filter(({ kind }) => kind === "corner").length);
  press("Edges");
  expect(screen.getByText(/The built-in ones are for the buffer UF, and yours is DF\..*add or import your own/)).toBeTruthy();
});

test("the orientation chosen in Settings first: both tabs ask only for the rest", async () => {
  globalThis.indexedDB = new IDBFactory();
  await withData((db) => saveSettings(db, { hold: GREEN }, DEFAULT_SETTINGS));
  localStorage.setItem(TAB_KEY, "algs");
  render(<StrictMode><App /></StrictMode>);
  await screen.findByText("Which letters do you use?");
  cleanup();
  localStorage.setItem(TAB_KEY, "solve");
  // Without a cube there is no scramble yet, so nothing is asked.
  await withData((db) => saveSettings(db, { hold: HIS }, { ...DEFAULT_SETTINGS, hold: GREEN }));
  await connected("Which letters do you use?");
  fireEvent.click(screen.getByRole("button", { name: /^Speffz/ }));
  press("Continue");
  await waitFor(() => expect(words()).toMatch(/^Scramble with White on top, orange in front/));
  expect([await chosen(), await lettering()]).toEqual([HIS, SCHEMES.speffz]);
});

test.each([
  ["a saved solve", async (db: IDBDatabase) => void (await addSolve(db, newSolve()))],
  ["a saved attempt", async (db: IDBDatabase) => void (await addAttempt(db, newAttempt((await startSession(db, newSession())).id)))],
])("%s without saved letters: nothing is asked on either tab, and no letters or buffers are saved", async (_, use) => {
  globalThis.indexedDB = new IDBFactory();
  await withData(async (db) => {
    await saveSettings(db, { hold: HIS }, DEFAULT_SETTINGS);
    await use(db);
  });
  await connected();
  press("Alg training");
  await setup();
  expect([await lettering(), await buffers()]).toEqual([null, null]);
});

test("a change rewrites the same scramble, leaves the cube alone and forgets the picture's angle", async () => {
  localStorage.setItem(ANGLE_KEY, JSON.stringify({ sideways: 80, down: 0 }));
  await connected();
  expect(screen.getByRole("button", { name: "Reset view" })).toBeTruthy();
  const [before, state] = [scramble(), cube.facelets];
  change();
  dragBy(-100, 0);
  press("Cancel");
  expect(scramble()).toEqual(before);
  expect(await chosen()).toEqual(HIS);

  change();
  dragBy(-100, 0);
  press("Use this");
  await waitFor(() => expect(words()).toContain("Scramble with White on top, green in front"));
  const rename = (turn: string) => turnAsHeld(turnAsReported(turn.replace("2", "") as QuarterTurn, HIS), GREEN) + (turn.endsWith("2") ? "2" : "");
  expect(scramble()).toEqual(before.map(rename));
  expect(scramble()).not.toEqual(before);
  expect(cube.facelets).toBe(state);
  expect(await chosen()).toEqual(GREEN);
  expect(screen.queryByRole("button", { name: "Reset view" })).toBeNull();
  // The picture is of the same cube, now with green in front.
  expect([...document.querySelectorAll<HTMLElement>("[data-sticker]")].map((each) => each.dataset.colour)).toEqual(stickersAsHeld(state, GREEN));

  // By the colours. What was on top comes to the front if the front goes to the top.
  change();
  const onTop = (name: string) => fireEvent.click(within(screen.getByRole("group", { name: "On top" })).getByRole("button", { name }));
  onTop("Yellow");
  expect(words()).toContain("Yellow on top, green in front");
  onTop("Green");
  expect(words()).toContain("Green on top, yellow in front");
});

test("the cube is turned by dragging, which starts nothing and is remembered, and Reset view puts it back", async () => {
  await connected();
  await scrambled();
  const stage = () => document.querySelector(".cube-3d-stage")!;
  const angle = () => document.querySelector<HTMLElement>(".cube-3d-cube")!.style.transform;
  const drag = async (by: number) => {
    await pause(550);
    fireEvent.pointerDown(stage(), { clientX: 100, clientY: 100, buttons: 1, pointerId: 1 });
    fireEvent.pointerMove(stage(), { clientX: 100 + by, clientY: 100, buttons: 1, pointerId: 1 });
    fireEvent.pointerUp(stage(), { pointerId: 1 });
    fireEvent.click(stage(), { detail: 1 });
    await pause(50);
  };
  const usual = angle();
  await drag(100);
  expect(words()).toContain("Tap or press space");
  const turned = angle();
  expect(turned).not.toBe(usual);
  expect(JSON.parse(localStorage.getItem(ANGLE_KEY)!)).toEqual({ sideways: 80, down: 0, ...HIS });
  // It is the same cube on the other tab.
  fireEvent.click(screen.getByRole("button", { name: "Alg training" }));
  await screen.findByRole("group", { name: "Corners or edges" });
  await pause(50);
  expect(angle()).toBe(turned);
  expect(localStorage.getItem(TAB_KEY)).toBe("algs");
  fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
  await pause(50);
  expect(angle()).toBe(usual);
  expect(screen.queryByRole("button", { name: "Reset view" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Solve" }));
  await screen.findByText("Tap or press space");
  // A plain tap with a small slip still counts, and leaves the cube as it was.
  await drag(3);
  expect(words()).toMatch(/MemoStop$/);
  expect(angle()).toBe(usual);
});
