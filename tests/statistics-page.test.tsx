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
import { addAttempt, addSolve, listAttempts, listSessions, listSolves, startSession } from "../src/storage/history";
import { listAlgorithms } from "../src/storage/algorithms";
import { DEFAULT_SETTINGS, readSettings } from "../src/storage/settings";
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
/** The texts of a table, one string for each row. */
const rowsOf = (selector: string) => [...document.querySelectorAll(`${selector} tbody tr`)].map((row) => [...row.children].map((cell) => cell.textContent).join(" "));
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
  expect(rowsOf(".statistics-times")).toEqual(["Total Single 30.00 30.00", "ao5 – –", "ao12 – –", "Memo Single 20.00 20.00", "ao5 – –", "ao12 – –", "Solve Single 10.00 10.00", "ao5 – –", "ao12 – –"]);
  expect(screen.getByText("Averages are rolling.").parentElement!.textContent).toContain("2/2 solved");
  const rows = () => rowsOf(".statistics-solves");
  expect(rows()).toEqual(["2 30.00 – – 20.00 10.00", "1 1:10.00 – – 1:00.00 10.00"]);
  tap(/^30.00/);
  const opened = screen.getByRole("region", { name: "Solve" });
  expect(opened.textContent).toContain("Memo 20.00, solve 10.00");
  expect(opened.querySelector(".statistics-scramble")!.textContent).toMatch(/^\S2 \S'$/);
  expect(within(opened).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Pair", "Recog", "Time"]);
  expect(within(opened).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["VT", "–", ((turns.length - 1) / 10).toFixed(2)]);
  history.back();
  await waitFor(() => expect(screen.queryByRole("region", { name: "Solve" })).toBeNull());
  await waitFor(() => expect(location.hash).toBe("#statistics"));

  tap(/^30.00/);
  tap("Delete");
  expect(await listSolves(db)).toHaveLength(2);
  tap("Yes, delete");
  await waitFor(() => expect(rows()).toEqual(["1 1:10.00 – – 1:00.00 10.00"]));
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
  expect(opened.textContent).toContain("Mistakes:Pair 1: did VT instead of TV");
  const time = ((turns.length - 1) / 10).toFixed(2);
  expect(within(opened).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Corners", time, "VT", "–", time]);
});

test("a full solve has the times of its edges and corners, and a DNF counts as one there", async () => {
  localStorage.setItem(KIND_KEY, "full");
  const edges = turnsOf((await loadBuiltIn()).find((each) => each.case.startsWith("UF>"))!.text, DEFAULT_SETTINGS.hold);
  const moves = [...edges, ...turns];
  const solve = { ...newSolve(), kind: "full", moves, startFacelets: toFacelets(applyMoves(solvedState(puzzle), moves.map(invertMove).reverse())) } as const;
  // The first corner turn is 2 seconds after the last edge turn.
  const moveMs = moves.map((_, i) => i * 100 + (i < edges.length ? 0 : 1900));
  await addSolve(db, { ...solve, outcome: "solved", moveMs, solveMs: moveMs.at(-1)! });
  await addSolve(db, { ...solve, outcome: "given-up", moveMs, solveMs: moveMs.at(-1)!, startedAt: "2026-02-01T10:00:00.000Z" });
  await show();
  const time = (count: number, more: number) => ((count - 1) / 10 + more).toFixed(2);
  await waitFor(() => expect(rowsOf(".statistics-times").slice(9)).toEqual([
    `Edges Single ${time(edges.length, 0)} DNF`, "ao5 – –", "ao12 – –", `Corners Single ${time(turns.length, 2)} DNF`, "ao5 – –", "ao12 – –",
  ]));
});

test("Reset deletes the solves of the kind that is shown after a question, and nothing else", async () => {
  await firstUse(db);
  const { id } = await startSession(db, { ...newSession(), cube: "bluetooth" });
  await addAttempt(db, newAttempt(id));
  for (const kind of ["corners", "edges", "full", "corners"] as const) await addSolve(db, { ...newSolve(), kind });
  const rest = async () => [(await listSolves(db)).filter(({ kind }) => kind !== "corners"), await listAlgorithms(db), await listAttempts(db), await listSessions(db), await readSettings(db)];
  const before = await rest();
  await show();
  tap("Reset");
  screen.getByText("Delete all 2 corners solves?");
  screen.getByText(/This cannot be undone\./);
  tap("Keep them");
  expect(await listSolves(db)).toHaveLength(4);
  tap("Reset");
  tap("Yes, delete");
  await screen.findByText("No solves of this kind yet.");
  expect(await listSolves(db)).toHaveLength(2);
  expect(await rest()).toEqual(before);
  // As after a reload.
  cleanup();
  history.replaceState(null, "", "/");
  await show();
  screen.getByText("No solves of this kind yet.");
  tap("Edges");
  expect(rowsOf(".statistics-solves")).toHaveLength(1);
  // The next solve is the first one again.
  cleanup();
  history.replaceState(null, "", "/");
  await addSolve(db, { ...newSolve(), outcome: "solved", memoMs: 20_000, solveMs: 10_000 });
  await show();
  expect(rowsOf(".statistics-solves")).toEqual(["1 30.00 – – 20.00 10.00"]);
});

test("the pairs in three orders, and a pair's own page and back", async () => {
  await firstUse(db);
  const { id } = await startSession(db, { ...newSession(), cube: "bluetooth" });
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const tries = [{ case: VT, executionMs: 3000 }, { case: LO, executionMs: 1000 }, { case: LO, outcome: "incorrect", done: VT }] as const;
  for (const [i, each] of tries.entries()) await addAttempt(db, { ...newAttempt(id), done: each.case, ...each, number: i + 1, recallMs: 1000, promptedAt: minutesAgo(9 - i), endedAt: minutesAgo(9 - i) });
  await show();
  tap("Pairs");
  await waitFor(() => expect(rowsOf(".statistics-pairs")).toEqual(["VT 1.00 3.00 4.00 100%", "LO 1.00 1.00 2.00 50%"]));
  const rows = () => rowsOf(".statistics-pairs").map((row) => row.split(" ")[0]);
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
