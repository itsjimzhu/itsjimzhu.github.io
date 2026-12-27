// @vitest-environment jsdom
// What only the whole app shows: an empty browser, the built-in algorithms, practice and the 3D cube in the Lab, on
// one connection. The cube, its address and all turns are made up.
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Hold } from "../src/algs/hold";
import { App } from "../src/app/App";
import { loadCube } from "../src/cube/state";
import * as sheets from "../src/storage/built-in/sheets";
import { loadBuiltIn } from "../src/storage/builtIn";
import { openDatabase } from "../src/storage/database";
import { listAttempts } from "../src/storage/history";
import { listAlgorithms } from "../src/storage/algorithms";
import { FakeBluetooth } from "./fake-browser";
import { FAKE_MAC, FakeGanCube } from "./fake-gan-cube";
import { drawHeld, picture } from "./picture-kit";
import { turnsOf } from "./training-helpers";

// Hundreds of rows take long to look through, and longer on a busy machine. See built-in-page.test.tsx.
configure({ asyncUtilTimeout: 20_000 });
vi.setConfig({ testTimeout: 60_000 });
const PATIENT = { interval: 500 };

const puzzle = await loadCube();
const set = await loadBuiltIn();
const HIS: Hold = { top: "U", front: "L" };
/** The corner stickers for the letters A to X. */
const STICKERS = "UBL UBR UFR UFL FUL FUR FDR FDL RUF RUB RDB RDF BUR BUL BDL BDR LUB LUF LDF LDB DFL DFR DBR DBL".split(" ");
const builtInFor = (letters: string) => {
  const name = ["UFR", ...[...letters].map((letter) => STICKERS[letter.charCodeAt(0) - 65])].join(">");
  return set.find((each) => each.case === name)!.text;
};

let sending: ReturnType<typeof setInterval> | undefined;
beforeEach(() => {
  history.pushState(null, "", "/");
  localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
});
afterEach(() => {
  clearInterval(sending);
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "bluetooth");
});

const show = () => render(<StrictMode><App /></StrictMode>);
const tap = async (name: string | RegExp) => void fireEvent.click(await screen.findByRole("button", { name }, PATIENT));
const link = async (name: string) => void fireEvent.click(await screen.findByRole("link", { name }));
const seen = (text: string | RegExp) => screen.findByText(text, undefined, PATIENT);
const words = () => document.body.textContent!;
const letters = () => document.querySelector(".practice-letters")?.textContent ?? "";
const status = () => screen.getByRole("status", { name: "Cube status" }).textContent;
/** On every page: "hold" only as an instruction. */
const noOldWords = () => expect(words().replaceAll(/Hold the cube still/g, "")).not.toMatch(/\b(hold|holds|held|holding)\b/i);

/** Sends its state by itself, as the owner's cube does about once a second. Here more often, to save time. */
function useCube() {
  const cube = new FakeGanCube(4, puzzle, { canListen: false });
  cube.connectMs = 5;
  const choose = vi.fn(async () => cube.device);
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value: Object.assign(new FakeBluetooth(choose), { getAvailability: async () => true }) });
  sending = setInterval(() => cube.gatt.connected && cube.sendFacelets(), 300);
  return { cube, choose };
}

test("the first visit: practice with the built-in algorithms, then the Lab with the 3D cube, on one connection", async () => {
  const { cube, choose } = useCube();
  show();
  await tap("Alg training");
  await tap("Yes");
  await tap(/^U F R B L D/);
  await tap("Continue");
  await seen("The app put in its 818 built-in algorithms, so you can start at once.");
  noOldWords();
  await tap("All");
  await tap(/^Connect and start: 15 pairs/);
  fireEvent.change(await screen.findByRole("textbox", { name: "MAC address" }), { target: { value: FAKE_MAC } });
  await tap("Connect");
  await waitFor(() => expect(letters()).not.toBe(""));
  for (let i = 0; i < 3; i++) {
    const asked = letters();
    for (const move of turnsOf(builtInFor(asked), HIS)) {
      act(() => cube.turn(move));
      await act(() => new Promise((done) => setTimeout(done, 5)));
    }
    await waitFor(() => expect(words()).toContain(`${asked} correct`));
    await waitFor(() => expect([asked, ""]).not.toContain(letters()));
  }
  noOldWords();
  await tap("Tap or space: pause");
  await tap("Stop");
  await seen(/Everything is saved\./);
  await seen("✓ Cube connected");

  await link("Lab");
  await waitFor(() => expect(status()).toContain("Connected and in sync"));
  expect(document.querySelector(".cube-3d")).toBeTruthy();
  await waitFor(() => expect(picture()).toBe(drawHeld(puzzle, cube.facelets, HIS)));
  act(() => cube.turn("R'"));
  await waitFor(() => expect(picture()).toBe(drawHeld(puzzle, cube.facelets, HIS)));
  expect(words()).toContain("To compare, use this orientation: white on top and orange in front.");
  noOldWords();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect([cube.connection, choose.mock.calls.length]).toEqual([1, 1]);

  const db = await openDatabase();
  const attempts = await listAttempts(db);
  const algorithms = await listAlgorithms(db);
  db.close();
  const right = attempts.filter(({ outcome }) => outcome === "correct");
  expect(right).toHaveLength(3);
  for (const { case: name, algorithmId } of right) expect(algorithms.find(({ id }) => id === algorithmId)).toMatchObject({ case: name, source: "built-in" });
});

test("importing a sheet and removing the built-in ones leave the solving orientation alone, and never call it hold", async () => {
  show();
  await link("Algorithms");
  await seen("The app put in its 818 built-in algorithms. You can edit or remove them.");
  await seen(/The app assumes this solving orientation: white on top and orange in front\./);
  noOldWords();
  const tab = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Sections" })).getByRole("button", { name }));
  tab("Settings");
  await tap(/: solving orientation$/);
  fireEvent.click(within(screen.getByRole("group", { name: "In front" })).getByRole("button", { name: "Green" }));
  noOldWords();
  await tap("Save");
  await seen("White on top and green in front");

  tab("Import");
  await seen(/818 in your list are marked as built in\./);
  noOldWords();
  fireEvent.change(screen.getByLabelText("Sheet file"), { target: { files: [new File([sheets.corner], "own.csv")] } });
  await seen("Built in too: 378");
  noOldWords();
  await tap("Save 378 algorithms");
  await seen("✓ Saved 378 corner algorithms");
  noOldWords();
  await tap("See them");
  tab("Import");
  // It is off while the page is still busy with the sheet.
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Remove the built-in ones…" }).disabled).toBe(false));
  await tap("Remove the built-in ones…");
  noOldWords();
  await tap("Yes, remove");
  await waitFor(() => expect(words()).toContain("Removed 440 built-in algorithms."));
  noOldWords();
  tab("Settings");
  await seen("White on top and green in front");
  noOldWords();
});
