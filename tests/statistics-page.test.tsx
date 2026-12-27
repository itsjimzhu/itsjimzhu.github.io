// @vitest-environment jsdom
// The statistics page in the whole app. All solves and attempts are made up.
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../src/app/App";
import { KIND_KEY } from "../src/app/solving/controller";
import { invertMove } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState, toFacelets } from "../src/cube/state";
import { loadBuiltIn, firstUse } from "../src/storage/builtIn";
import { openDatabase } from "../src/storage/database";
import { addAttempt, addSolve, listSolves, startSession } from "../src/storage/history";
import { DEFAULT_SETTINGS } from "../src/storage/settings";
import { turnsOf } from "./learn-helpers";
import { newAttempt, newSession, newSolve } from "./storage-helpers";

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });

const puzzle = await loadCube();
const VT = "UFR>DFR>LDB";
const LO = "UFR>RDF>BDL";
const turns = turnsOf((await loadBuiltIn()).find((each) => each.case === VT)!.text, DEFAULT_SETTINGS.hold);

let db: IDBDatabase;
beforeEach(async () => {
  history.pushState(null, "", "/");
  localStorage.clear();
  localStorage.setItem(KIND_KEY, "corners");
  globalThis.indexedDB = new IDBFactory();
  db = await openDatabase();
});
afterEach(() => {
  cleanup();
  db.close();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tap = (name: string | RegExp) => fireEvent.click(button(name));
async function show() {
  render(<StrictMode><App /></StrictMode>);
  fireEvent.click(await screen.findByRole("link", { name: "Statistics" }));
  await screen.findByRole("navigation", { name: "Sections" });
}

test("with nothing saved it says what to do, and goes there", async () => {
  await show();
  expect(screen.getByRole("region").textContent).toContain("No solves of this kind yet.");
  tap("Pairs");
  await screen.findByText(/No tries with corners yet/);
  tap("Go to alg training");
  await waitFor(() => expect(button("Alg training").getAttribute("aria-pressed")).toBe("true"));
});

test("a solve opens with its scramble and pairs, back closes it, and it is deleted after a question", async () => {
  const solve = { ...newSolve(), cube: "bluetooth", outcome: "solved", memoMs: 20_000, solveMs: 10_000 } as const;
  await addSolve(db, { ...solve, startedAt: "2026-01-30T10:00:00.000Z", memoMs: 60_000 });
  const start = toFacelets(applyMoves(solvedState(puzzle), turns.map(invertMove).reverse()));
  await addSolve(db, { ...solve, startFacelets: start, moves: turns, moveMs: turns.map((_, i) => i * 100) });
  await show();
  expect(screen.getAllByRole("definition").map((each) => each.textContent)).toEqual(["30.00", "–", "–", "100%", "40.00", "10.00"]);
  const rows = () => screen.getAllByRole("listitem").map((row) => row.querySelector("strong")!.textContent);
  expect(rows()).toEqual(["30.00", "1:10.00"]);
  tap(/^30.00/);
  const opened = screen.getByRole("region", { name: "Solve" });
  expect(opened.textContent).toContain("Memo 20.00, solve 10.00");
  expect(opened.querySelector(".statistics-scramble")!.textContent).toMatch(/^\S2 \S'$/);
  expect(within(opened).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["VT", "–", ((turns.length - 1) / 10).toFixed(2)]);
  history.back();
  await waitFor(() => expect(screen.queryByRole("region", { name: "Solve" })).toBeNull());
  await waitFor(() => expect(location.hash).toBe("#statistics"));

  tap(/^30.00/);
  tap("Delete");
  expect(await listSolves(db)).toHaveLength(2);
  tap("Yes, delete");
  await waitFor(() => expect(rows()).toEqual(["1:10.00"]));
  expect(await listSolves(db)).toMatchObject([{ memoMs: 60_000 }]);
});

test("an old DNF opens with its review", async () => {
  localStorage.setItem(KIND_KEY, "full");
  // It needed the opposite pair.
  const start = toFacelets(applyMoves(solvedState(puzzle), turns));
  await addSolve(db, { ...newSolve(), kind: "full", outcome: "given-up", startFacelets: start, moves: turns, moveMs: turns.map((_, i) => i * 100) });
  await show();
  tap(/^DNF/);
  const opened = screen.getByRole("region", { name: "Solve" });
  expect(opened.textContent).toContain("Pair 1 was VT. TV would have solved it.");
  const time = ((turns.length - 1) / 10).toFixed(2);
  expect(within(opened).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Corners", time, "VT", "–", time]);
});

test("the pairs in three orders, and a pair's own page and back", async () => {
  await firstUse(db);
  const { id } = await startSession(db, { ...newSession(), cube: "bluetooth" });
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const tries = [{ case: VT, executionMs: 3000 }, { case: LO, executionMs: 1000 }, { case: LO, outcome: "incorrect", done: VT }] as const;
  for (const [i, each] of tries.entries()) await addAttempt(db, { ...newAttempt(id), done: each.case, ...each, number: i + 1, recallMs: 1000, promptedAt: minutesAgo(9 - i), endedAt: minutesAgo(9 - i) });
  await show();
  tap("Pairs");
  await screen.findByRole("table");
  const rows = () => screen.getAllByRole("listitem").map((row) => row.querySelector("strong")!.textContent);
  expect(rows()).toEqual(["VT", "LO"]);
  expect(button(/^LO/).textContent).toBe("LO2.00 s, 50% rightRecall 1.00 s, turning 1.00 s");
  tap("Weakest");
  screen.getByText("One moment…");
  await waitFor(() => expect(rows().sort()).toEqual(["LO", "VT"]));
  tap("Most missed");
  expect(rows()).toEqual(["LO"]);
  tap(/^LO/);
  await screen.findByRole("heading", { name: "Pair LO" });
  history.back();
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Pair LO" })).toBeNull());
  await waitFor(() => expect([location.hash, rows()]).toEqual(["#statistics", ["LO"]]));
});
