// @vitest-environment jsdom
// The algorithms that come with the app, as the user meets them, in the whole app with an empty browser.
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBObjectStore } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../src/app/App";
import { loadCube } from "../src/cube/state";
import { addAlgorithm, deleteAlgorithm, listAlgorithms, toRow } from "../src/storage/algorithms";
import * as sheets from "../src/storage/built-in/sheets";
import { firstUse, loadBuiltIn } from "../src/storage/builtIn";
import { openDatabase, transact } from "../src/storage/database";
import { DEFAULT_SETTINGS, saveSettings } from "../src/storage/settings";
import { exportTraining } from "../src/storage/transfer";
import { AB, Aa, answerQuestions, freshBrowser, open, typed } from "./storage-helpers";

// Finding something by its role takes long with hundreds of rows on the page, and longer on a busy machine.
configure({ asyncUtilTimeout: 20_000 });
vi.setConfig({ testTimeout: 60_000 });

/**
 * Between two looks at the page. The made-up database needs one round of the event loop for each
 * algorithm. If a look at hundreds of rows takes longer than the usual 50 ms, as on a busy machine,
 * every round has one, and saving hundreds then takes minutes. A change of the page is seen at once anyway.
 */
const PATIENT = { interval: 500 };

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

const tap = async (name: string | RegExp) => void fireEvent.click(await screen.findByRole("button", { name }, PATIENT));
const tab = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Sections" })).getByRole("button", { name }));
const seen = (text: string | RegExp) => screen.findByText(text, undefined, PATIENT);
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
  await answerQuestions(db);
  await show("practice");
  await seen("The app put in its 818 built-in algorithms, so you can start at once.");
  expect(screen.getByRole("heading", { level: 1 }).parentElement!.textContent).toContain("378 corner pairs with an algorithm");
  expect(words()).not.toMatch(/import/i);
  await waitFor(() => expect(words()).toContain("Nothing to review, 8 new. About 8 minutes."));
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

test("first visit to Add: they are put in there too, and it says so", async () => {
  await show("add");
  await seen("The app put in its 818 built-in algorithms. Yours are saved beside them.");
  expect(await listAlgorithms(db)).toHaveLength(818);
  cleanup();
  db.close();
  db = await openDatabase();
  await show("add");
  await seen("Your solving orientation");
  await waitFor(async () => expect(await firstUse(db)).toEqual({ putIn: 0, problem: null }));
  expect(words()).not.toContain("The app put in");
});

test("Add: the disk is full, so it says that they were not put in, and can try again", async () => {
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
    throw new DOMException("made up", "QuotaExceededError");
  });
  await show("add");
  await seen(/The built-in algorithms were not put in\. .*no space left/);
  // He can still add his own.
  expect(screen.getByRole("button", { name: /start$/i })).toBeTruthy();
  put.mockRestore();
  await tap("Try again");
  await seen(/The app put in its 818/);
  expect(words()).not.toContain("were not put in");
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
  await answerQuestions(db);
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
  await answerQuestions(db);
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
  await answerQuestions(db);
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

test("his own sheet, the same but for 8: all of it stays when the built-in ones are removed, and the app says so", async () => {
  let csv = sheets.corner;
  for (const { text } of set.filter(({ kind }) => kind === "corner").slice(0, 8)) csv = csv.replace(text, `U U' ${text}`);
  await show("algorithms");
  await seen(/818 algorithms saved/);
  tab("Import");
  await seen(/Those that are in your sheets too stay\./);
  fireEvent.change(screen.getByLabelText("Sheet file"), { target: { files: [new File([csv], "own.csv")] } });
  await seen("Corners: check before saving");
  expect(screen.getByLabelText("Counts").textContent).toBe("New, will be saved8Need a look, not saved0Built in too, will count as yours370Already saved0Pairs left blank0");
  await seen("Built in too: 370");
  await tap("Save 378 algorithms");
  await seen("✓ Saved 378 corner algorithms");
  await seen("370 of them were here as built in, and now count as yours. They stay if you remove the built-in ones.");
  await tap("See them");
  await openPair("AB");
  expect(document.querySelector('[data-main="true"]')!.textContent).toContain("From your sheet.");
  await tap("Back to the list");
  tab("Import");
  await seen(/448 in your list are marked as built in\./);
  await tap("Remove the built-in ones…");
  expect(screen.getByRole("group", { name: /^Remove 448 built-in algorithms\?/ }).textContent).toContain("Your own 378 algorithms and your attempts stay.");
  await tap("Yes, remove");
  await waitFor(() => expect(status()).toContain("Removed 448 built-in algorithms."));
  expect(await listAlgorithms(db)).toHaveLength(378);
});

test("exactly the built-in sheet: it can be saved as his, though nothing in it is new", async () => {
  await show("algorithms");
  await seen(/818 algorithms saved/);
  tab("Import");
  fireEvent.change(screen.getByLabelText("Sheet file"), { target: { files: [new File([sheets.edge], "edges.csv")] } });
  await tap("Save 440 algorithms");
  await seen("They were here as built in, and now count as yours. They stay if you remove the built-in ones.");
  expect((await listAlgorithms(db)).filter(({ source }) => source === "sheet")).toHaveLength(440);
});

test("with one from an earlier version of the app: it is called that, and the newer one is only offered", async () => {
  await firstUse(db);
  const [now] = await listAlgorithms(db, AB);
  const old = { ...now, text: Aa };
  await transact(db, "readwrite", ["algorithms"], (tx) => void tx.objectStore("algorithms").put(toRow(old)));
  await show("algorithms");
  tab("Import");
  await seen("1 of those is from an earlier version of the app, which now has another one for that pair. Nothing changes unless you want it.");
  await seen("Add 1 beside those you have");
  await seen("The main algorithms stay the main ones.");
  expect(words()).not.toContain("Add 1 beside yours");
  tab("Algorithms");
  await openPair("AB");
  await seen(/Built in, from an earlier version of the app\./);
  expect(words()).toContain(`The app now has another built-in one: ${builtInAb}`);
  expect(words()).not.toContain("Put the built-in one back");
  await tap("Use the newer built-in one");
  await waitFor(() => expect(status()).toBe("The newer built-in one is the main one now. The older one is still here."));
  const cards = [...document.querySelectorAll(".library-cards .library-card")].map((each) => each.textContent);
  expect(cards[0]).toContain(`${builtInAb}★ Main. Built in.`);
  expect(cards[1]).toContain(`${Aa}Built in, from an earlier version of the app.`);
});

test("merging an older backup of the set: it says that the deleted one comes back", async () => {
  await firstUse(db);
  const { json } = await exportTraining(db, cube);
  const other = await open("small");
  await addAlgorithm(other, cube, typed(AB, Aa));
  const small = (await exportTraining(other, cube)).json;
  await deleteAlgorithm(db, (await listAlgorithms(db, AB))[0].id);
  await show("algorithms");
  await seen(/817 algorithms saved/);
  tab("Backup");
  const load = (text: string) => fireEvent.change(screen.getByLabelText("Backup file"), { target: { files: [new File([text], "b.json")] } });
  load(small);
  await seen("Not in the file, so they go: 817 built-in algorithms.");
  await tap("Cancel");
  load(json);
  await seen("Not here now: 1 algorithm from the file. If you deleted it here, it comes back.");
  expect(words()).not.toContain("Not in the file");
  await tap("Load it");
  await seen("Not here before: 1 algorithm from the file. If you had deleted it here, it is back.");
  expect(await listAlgorithms(db)).toHaveLength(818);
});
