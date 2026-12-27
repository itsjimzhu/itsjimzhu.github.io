// @vitest-environment jsdom
// The algorithms that come with the app, as the user meets them, in the whole app with an empty browser.
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBObjectStore } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../src/app/App";
import { loadCube } from "../src/cube/state";
import { addAlgorithm, listAlgorithms } from "../src/storage/algorithms";
import { firstUse, loadBuiltIn } from "../src/storage/builtIn";
import { openDatabase } from "../src/storage/database";
import { DEFAULT_SETTINGS, saveSettings } from "../src/storage/settings";
import { exportTraining } from "../src/storage/transfer";
import { AB, Aa, freshBrowser, open, typed } from "./storage-helpers";

// Finding something by its role takes long with hundreds of rows on the page, and longer on a busy machine.
configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });

const cube = await loadCube();
const set = await loadBuiltIn();
const builtInAb = set.find((each) => each.case === AB)!.text;
let db: IDBDatabase;
beforeEach(async () => {
  freshBrowser();
  localStorage.clear();
  db = await openDatabase();
});
afterEach(() => {
  cleanup();
  db.close();
  vi.restoreAllMocks();
});

const tap = async (name: string | RegExp) => void fireEvent.click(await screen.findByRole("button", { name }));
const tab = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Sections" })).getByRole("button", { name }));
const seen = (text: string | RegExp) => screen.findByText(text);
const words = () => document.body.textContent!;
const status = () => screen.getByRole("status", { name: "Message" }).textContent;
const openPair = async (letters: string) => {
  fireEvent.change(await screen.findByRole("searchbox"), { target: { value: letters } });
  await waitFor(() => expect(document.querySelectorAll(".library-rows button")).toHaveLength(1));
  fireEvent.click(document.querySelector(".library-rows button")!);
  await screen.findByRole("heading", { name: `Pair ${letters}` });
};
async function show(page: "practice" | "algorithms" | "add") {
  history.replaceState(null, "", `/#${page}`);
  render(<StrictMode><App /></StrictMode>);
  if (page === "algorithms") await screen.findByRole("navigation", { name: "Sections" });
}

test("first visit to Practice: it says so in one line, and pairs are ready", async () => {
  await show("practice");
  await seen("The app put in its 818 built-in algorithms, so you can start at once.");
  expect(screen.getByRole("heading", { level: 1 }).parentElement!.textContent).toContain("378 corner pairs with an algorithm");
  expect(words()).not.toMatch(/import/i);
  await waitFor(() => expect(words()).toContain("15 pairs"));
  expect(await listAlgorithms(db)).toHaveLength(818);
});

test("first visit to Algorithms: it says so, and does not ask to import or to back up", async () => {
  await show("algorithms");
  await seen("The app put in its 818 built-in algorithms. You can edit or remove them.");
  expect(words()).toContain("818 algorithms saved. 0 pairs without one.");
  await saveSettings(db, { hold: DEFAULT_SETTINGS.hold }, DEFAULT_SETTINGS);
  fireEvent.focus(window);
  await waitFor(() => expect(words()).not.toContain("The app assumes"));
  expect(words()).not.toContain("You have no backup yet");
  await openPair("AB");
  await seen(/Built in\./);
});

test("first visit to Add: they are put in there too", async () => {
  await show("add");
  await waitFor(async () => expect(await listAlgorithms(db)).toHaveLength(818));
});

test("edited, put back, deleted and put back", async () => {
  await show("algorithms");
  await openPair("AB");
  await tap(`Edit: ${builtInAb}`);
  fireEvent.change(screen.getByRole("textbox", { name: "Algorithm" }), { target: { value: Aa } });
  await tap("Save");
  await tap("Put the built-in one back");
  await waitFor(() => expect(status()).toBe("The built-in one is back, as the main one. Your other one is still here."));
  expect(document.querySelector('[data-main="true"]')!.textContent).toContain(builtInAb);
  expect(screen.queryByRole("button", { name: "Put the built-in one back" })).toBeNull();
  await tap(`Delete: ${builtInAb}`);
  await seen(/You can put it back here\./);
  await tap("Yes, delete");
  await tap("Put the built-in one back");
  await waitFor(async () => expect(await listAlgorithms(db, AB)).toHaveLength(2));
});

test("removed after a question, not put back by itself, and put in again when asked", async () => {
  await show("algorithms");
  await seen(/818 algorithms saved/);
  tab("Import");
  await tap("Remove the built-in ones…");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep them" }));
  await tap("Keep them");
  expect(await listAlgorithms(db)).toHaveLength(818);
  await tap("Remove the built-in ones…");
  await tap("Yes, remove");
  await waitFor(() => expect(status()).toContain("Removed 818 built-in algorithms."));
  cleanup();
  await show("practice");
  await seen("There are no algorithms for corners here.");
  expect(await listAlgorithms(db)).toEqual([]);
  cleanup();
  await show("algorithms");
  await tap("Put in 818");
  await waitFor(() => expect(status()).toBe("Added 818 built-in algorithms."));
});

test("with his own already: offered, and No thanks ends that", async () => {
  await addAlgorithm(db, cube, typed(AB, Aa));
  await show("algorithms");
  await seen(/also for 817 pairs that you have none for/);
  await tap("No thanks");
  await waitFor(() => expect(words()).not.toContain("817 pairs that you have none for"));
  tab("Import");
  await tap("Put in 817 for pairs without one");
  await waitFor(() => expect(status()).toBe("Added 817 built-in algorithms."));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add 1 beside yours" }).disabled).toBe(false));
  await tap("Add 1 beside yours");
  await waitFor(() => expect(status()).toContain("Your main ones stay."));
  expect((await listAlgorithms(db, AB)).find(({ isMain }) => isMain)!.text).toBe(Aa);
});

test("another corner buffer: both pages say whose buffer the built-in ones are for", async () => {
  await saveSettings(db, { cornerBuffer: "UBL" }, DEFAULT_SETTINGS);
  await show("practice");
  await seen(/built-in ones are for the buffer UFR, and yours is UBL/);
  cleanup();
  await show("algorithms");
  tab("Import");
  await seen("The built-in corner algorithms are for the buffer UFR. Yours is UBL, so they are not added.");
  expect(await listAlgorithms(db)).toHaveLength(440);
});

test("the disk is full: Practice says so, and can try again", async () => {
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
    throw new DOMException("made up", "QuotaExceededError");
  });
  await show("practice");
  await seen(/no space left/);
  put.mockRestore();
  await tap("Try again");
  await seen(/The app put in its 818/);
});

test("a backup on a new device: loading it is one tap, and gives his own list", async () => {
  const his = await open("his");
  await firstUse(his);
  await addAlgorithm(his, cube, typed(AB, Aa));
  const { json } = await exportTraining(his, cube);
  await show("algorithms");
  await seen(/818 algorithms saved/);
  tab("Backup");
  fireEvent.change(screen.getByLabelText("Backup file"), { target: { files: [new File([json], "b.json")] } });
  await seen("Takes out the 818 built-in algorithms here first, so that your list is as in the file.");
  expect(screen.queryByRole("button", { name: "Replace…" })).toBeNull();
  await tap("Load it");
  await seen("✓ Backup loaded");
  expect((await exportTraining(db, cube)).json).toBe(json);
});
