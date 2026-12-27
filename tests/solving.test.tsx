// @vitest-environment jsdom
// Timed solves on the home page, in the whole app with the real solver. The cube, its address and the solves are made up.
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Hold } from "../src/algs/hold";
import { turnAsReported } from "../src/algs/view";
import { App } from "../src/app/App";
import { KIND_KEY } from "../src/app/solving/controller";
import { TAB_KEY } from "../src/app/TimerPage";
import { invertMove, type QuarterTurn } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState, toFacelets } from "../src/cube/state";
import * as scrambles from "../src/solves/scramble";
import { listAlgorithms } from "../src/storage/algorithms";
import { loadBuiltIn } from "../src/storage/builtIn";
import { openDatabase, transact, done } from "../src/storage/database";
import type { SavedSolve } from "../src/storage/types";
import { ANGLE_KEY } from "../src/ui/timer/LiveCube";
import { FakeBluetooth } from "./fake-browser";
import { FAKE_MAC, FakeGanCube } from "./fake-gan-cube";
import { turnsOf } from "./learn-helpers";

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });

const HIS: Hold = { top: "U", front: "L" };
const puzzle = await loadCube();
const set = await loadBuiltIn();
const PAIRS = [["UFR>DFR>LDB", "VT"], ["UFR>UBR>DFL", "BU"]] as const;
const algs = PAIRS.map(([name]) => turnsOf(set.find((each) => each.case === name)!.text, HIS));
const target = applyMoves(solvedState(puzzle), algs.flat().map(invertMove).reverse());

let cube: FakeGanCube;
beforeEach(() => {
  history.pushState(null, "", "/");
  localStorage.clear();
  localStorage.setItem(KIND_KEY, "corners");
  globalThis.indexedDB = new IDBFactory();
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

async function connected() {
  render(<StrictMode><App /></StrictMode>);
  await waitFor(() => expect(words()).toBe("Connect cube"));
  fireEvent.click(screen.getAllByRole("button", { name: "Connect cube" })[0]);
  fireEvent.change(await screen.findByRole("textbox", { name: "MAC address" }), { target: { value: FAKE_MAC } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  await waitFor(() => expect(words()).toContain("Next turn"));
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

test("the cube is turned by dragging, which starts nothing and is remembered, and Reset puts it back", async () => {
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
  expect(JSON.parse(localStorage.getItem(ANGLE_KEY)!)).toEqual({ sideways: 80, down: 0 });
  // It is the same cube on the other tab.
  fireEvent.click(screen.getByRole("button", { name: "Alg training" }));
  await screen.findByRole("group", { name: "Corners or edges" });
  await pause(50);
  expect(angle()).toBe(turned);
  expect(localStorage.getItem(TAB_KEY)).toBe("algs");
  fireEvent.click(screen.getByRole("button", { name: "Reset the cube's picture" }));
  await pause(50);
  expect(angle()).toBe(usual);
  expect(screen.queryByRole("button", { name: "Reset the cube's picture" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Solve" }));
  await screen.findByText("Tap or press space");
  // A plain tap with a small slip still counts, and leaves the cube as it was.
  await drag(3);
  expect(words()).toMatch(/MemoStop$/);
  expect(angle()).toBe(usual);
});
