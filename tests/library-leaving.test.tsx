// @vitest-environment jsdom
// The back gesture, Home and a reload inside the algorithm screens, in the whole app. Everything is synthetic.
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../src/app/App";
import { loadCube } from "../src/cube/state";
import { addAlgorithm, listAlgorithms } from "../src/storage/algorithms";
import { DATABASE_NAME, STEPS } from "../src/storage/database";
import { exportTraining } from "../src/storage/transfer";
import { AB, Aa, Ab, freshBrowser, open, typed } from "./storage-helpers";

// Finding something by its role takes long with hundreds of rows on the page, and longer on a busy machine.
configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });

const cube = await loadCube();
let db: IDBDatabase;
beforeEach(async () => {
  freshBrowser();
  localStorage.clear();
  history.pushState(null, "", "/");
  db = await open(DATABASE_NAME);
  await addAlgorithm(db, cube, typed(AB, Aa));
  URL.createObjectURL = () => "blob:made-up";
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  render(<StrictMode><App /></StrictMode>);
  fireEvent.click(await screen.findByRole("link", { name: "Algorithms" }));
  await list();
});
afterEach(() => {
  cleanup();
  db.close();
  vi.restoreAllMocks();
});

const list = () => waitFor(() => expect(screen.getByRole("searchbox").closest("[hidden]")).toBeNull());
const home = () => screen.findByRole("link", { name: "Lab" });
const tap = async (name: string | RegExp) => void fireEvent.click(await screen.findByRole("button", { name }));
const tab = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Sections" })).getByRole("button", { name }));
const pair = () => screen.findByRole("heading", { name: "Pair AB" });
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Algorithm" });
const question = () => screen.queryByRole("group", { name: /^Lose what you typed\?/ });
/** Back, and what the app then does about it. */
const back = () => act(async () => {
  history.back();
  await new Promise((done) => setTimeout(done, 60));
});
const choose = (label: string, text: string, name: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { files: [new File([text], name)] } });
/** Whether the browser would ask before a reload. */
const reloadAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

async function openPair() {
  fireEvent.click(document.querySelector<HTMLElement>(`[data-case="${AB}"]`)!);
  await pair();
}

test("back closes the form, then the pair, then leaves", async () => {
  await openPair();
  await tap("Add algorithm");
  await back();
  await pair();
  expect(location.hash).toBe("#algorithms");
  await back();
  await list();
  await back();
  await home();
});

test("typed text: back asks, back again closes the question, and only the answer loses it", async () => {
  await openPair();
  await tap(`Edit: ${Aa}`);
  expect(reloadAsks()).toBe(false);
  fireEvent.change(box(), { target: { value: Ab } });
  expect(reloadAsks()).toBe(true);
  box().focus();
  await back();
  expect(question()).not.toBeNull();
  expect(document.activeElement!.textContent).toBe("Keep typing");
  await back();
  expect(question()).toBeNull();
  expect(box().value).toBe(Ab);
  expect(document.activeElement).toBe(box());
  await back();
  await tap("Keep typing");
  expect(box().value).toBe(Ab);
  await tap("Cancel");
  await tap("Yes, lose it");
  await pair();
  expect(reloadAsks()).toBe(false);
  expect((await listAlgorithms(db)).map(({ text }) => text)).toEqual([Aa]);
  // As it was, or only spaces, is nothing to lose.
  await tap(`Edit: ${Aa}`);
  fireEvent.change(box(), { target: { value: `${Aa} ` } });
  await back();
  await pair();
});

test("saving leaves nothing to ask about", async () => {
  await openPair();
  await tap("Add algorithm");
  fireEvent.change(box(), { target: { value: `U U' ${Aa}` } });
  await tap("Save");
  await pair();
  await waitFor(() => expect(reloadAsks()).toBe(false));
  await back();
  await list();
});

test("Home leaves from an open pair at once, and asks only about typed text", async () => {
  await openPair();
  await tap("Home, leave Algorithms");
  await home();
  fireEvent.click(await screen.findByRole("link", { name: "Algorithms" }));
  await list();
  await openPair();
  await tap("Add algorithm");
  fireEvent.change(box(), { target: { value: "R" } });
  await tap("Home, leave Algorithms");
  expect(question()).not.toBeNull();
  await tap("Keep typing");
  expect(box().value).toBe("R");
  await tap("Home, leave Algorithms");
  await tap("Yes, lose it");
  await home();
  expect(location.hash).toBe("");
  expect(reloadAsks()).toBe(false);
});

test("back answers the delete question with no", async () => {
  await openPair();
  await tap(`Delete: ${Aa}`);
  await back();
  expect(screen.queryByRole("button", { name: "Yes, delete" })).toBeNull();
  await pair();
  expect(await listAlgorithms(db)).toHaveLength(1);
});

test("settings: back closes the editor, and asks first about typed letters", async () => {
  tab("Settings");
  await tap("Change: buffers");
  await back();
  await tap("Edit single letters: letters");
  fireEvent.change(screen.getByLabelText("UBL"), { target: { value: "Z" } });
  expect(reloadAsks()).toBe(true);
  await back();
  expect(question()).not.toBeNull();
  await tap("Yes, lose it");
  await screen.findByRole("group", { name: "Letters" });
  await back();
  await home();
});

test("import: back closes the question and the sheet, and nothing is saved", async () => {
  tab("Import");
  choose("Sheet file", `,A,B\nA,,"${Ab}"\nB,,`, "letters.csv");
  await screen.findByText("Corners or edges?");
  await back();
  await screen.findByRole("heading", { name: "Import a sheet" });
  choose("Sheet file", `UFR>x>y,UBL,UBR\nUBL,,"${Ab}"\nUBR,,`, "corners.csv");
  await screen.findByText("Corners: check before saving");
  await back();
  await screen.findByRole("heading", { name: "Import a sheet" });
  await back();
  await home();
  expect(await listAlgorithms(db)).toHaveLength(1);
});

test("backup: back closes the replace question, then the file, and the question about the download", async () => {
  tab("Backup");
  const { json } = await exportTraining(db, cube);
  choose("Backup file", json, "b.json");
  await tap("Replace…");
  await back();
  expect(screen.queryByRole("button", { name: "Yes, replace" })).toBeNull();
  await screen.findByText("Load this backup?");
  await back();
  await tap("Save a backup");
  await screen.findByText("Is the file in your downloads?");
  await back();
  expect(screen.queryByText("Is the file in your downloads?")).toBeNull();
  expect(screen.getByText("None that you confirmed")).toBeTruthy();
  await back();
  await home();
});

test("once the database is closed, nothing holds him back", async () => {
  await openPair();
  await tap("Add algorithm");
  fireEvent.change(box(), { target: { value: "R" } });
  await act(async () => {
    (await open(DATABASE_NAME, { steps: [...STEPS, () => {}] })).close();
  });
  await screen.findByText(/connection to the saved data was closed/);
  expect(reloadAsks()).toBe(false);
  await back();
  await home();
});
