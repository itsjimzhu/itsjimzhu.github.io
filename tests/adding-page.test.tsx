// @vitest-environment jsdom
// The screens for adding an algorithm with their real controller, a made-up cube and pretend time. All synthetic.
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../src/app/App";
import type { Stage } from "../src/app/addingTypes";
import { CHOICE_KEY } from "../src/app/practice/remember";
import { addAlgorithm, listAlgorithms } from "../src/storage/algorithms";
import { declineBuiltIn } from "../src/storage/builtIn";
import { openDatabase } from "../src/storage/database";
import { AddScreens } from "../src/ui/adding/AddScreens";
import { LOOK_MS } from "../src/ui/adding/ResultScreen";
import { otherWords } from "../src/ui/adding/words";
import { addingKit, CORNER, HOLD } from "./adding-kit";
import { FakeBluetooth } from "./fake-browser";
import { FAKE_MAC, FakeGanCube } from "./fake-gan-cube";
import { cube } from "./lab-kit";
import { ALGS } from "./practice-kit";
import { answerQuestions } from "./storage-helpers";
import { turnsOf, undo } from "./training-helpers";

// Algorithms opens with all 818 built-in ones, which takes seconds on a busy machine. The usual limit is 1 second.
configure({ asyncUtilTimeout: 20_000 });
vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "bluetooth");
});

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const tap = (name: string | RegExp) => fireEvent.click(button(name));
const during = (run: () => Promise<unknown>) => act(async () => void (await run()));
const said = () => screen.getByRole("status", { name: "Now" }).textContent;
const text = () => document.body.textContent;
const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: /own/ });

/** Until Save works. */
const look = () => during(() => new Promise((done) => setTimeout(done, LOOK_MS + 50)));

async function show(options?: Parameters<typeof addingKit>[0]) {
  const kit = await addingKit(options);
  const leaveAnyway = vi.fn();
  const practise = vi.fn();
  render(<AddScreens adding={kit.adding} lab={kit.lab} leave={() => void (kit.adding.mayLeave() && leaveAnyway())} leaveAnyway={leaveAnyway} practise={practise} />);
  return { kit, leaveAnyway, practise };
}

describe("the screens", () => {
  test("from Start to saved, by the buttons", async () => {
    const { kit, practise } = await show();
    expect(text()).toContain("White on top, orange in front");
    tap("Start");
    expect(said()).toBe("Wait. Keep the cube still.");
    expect(button("Done").disabled).toBe(true);
    expect(text()).not.toMatch(/\bGo\b/);
    act(() => kit.clock.advance(200));
    expect(screen.getByRole("heading", { name: "Go" })).toBeTruthy();
    expect(text()).toContain("White on top, orange in front");
    act(() => kit.turn(["L", "L"]));
    expect(screen.getByRole("region", { name: "What the cube reported" }).textContent).toBe("The cube reported 2 turnsF2");
    tap("Again");
    act(() => kit.clock.advance(200));
    act(() => kit.turn(kit.turnsFor(CORNER)));
    tap("Done");
    expect(said()).toBe("Checking.");
    await during(() => kit.finish());
    const { pair, notations } = kit.result;
    expect(screen.getByRole("heading", { name: pair.letters })).toBeTruthy();
    expect(text()).toContain("Corners, buffer UFR");
    expect(text()).toContain("not quite what you did");
    const picks = within(screen.getByRole("group", { name: "Notation" })).getAllByRole("button");
    expect(picks).toHaveLength(notations!.length);
    expect(picks.map((each) => each.getAttribute("aria-pressed"))[0]).toBe("true");
    expect(await kit.saved()).toEqual([]);
    // A second touch where Done was, before he can have looked. One after 0.7 s was seen to save.
    expect(LOOK_MS).toBeGreaterThanOrEqual(1000);
    expect(button(`Save ${pair.letters}`).disabled).toBe(true);
    tap(`Save ${pair.letters}`);
    await during(() => kit.settle());
    expect(await kit.saved()).toEqual([]);
    await look();
    tap(`Save ${pair.letters}`);
    await during(() => kit.settle());
    expect(screen.getByRole("heading", { name: `✓ ${pair.letters} is saved` })).toBeTruthy();
    tap(`Practise ${pair.letters}`);
    expect(practise.mock.calls[0][0]).toMatchObject({ case: CORNER });
    tap("Add another");
    expect(said()).toBe("Wait. Keep the cube still.");
  });

  test("typing his own: says what is wrong, and Save is off until it is right", async () => {
    const { kit } = await show();
    await during(() => kit.take(kit.turnsFor(CORNER)));
    const { letters } = kit.result.pair;
    await look();
    fireEvent.change(field(), { target: { value: "R U" } });
    expect(text()).toContain("! This does something other than what was done on the cube.");
    expect(button(`Save ${letters}`).disabled).toBe(true);
    fireEvent.change(field(), { target: { value: ALGS.get(CORNER) } });
    expect(text()).toContain(`✓ This does ${letters}.`);
    fireEvent.change(field(), { target: { value: `${ALGS.get(CORNER)} y` } });
    expect(text()).toContain("leaves the whole cube turned");
    expect(button(`Save ${letters}`).disabled).toBe(false);
  });

  test("the hold: the colour in front is used at once, Start is off until then, and the result names it", async () => {
    const { kit } = await show();
    const pick = (label: string, colour: string) => fireEvent.click(within(screen.getByRole("group", { name: label })).getByRole("button", { name: colour }));
    tap("Change");
    expect(button("Choose the orientation first").disabled).toBe(true);
    pick("On top", "Yellow");
    expect(within(screen.getByRole("group", { name: "In front" })).queryByRole("button", { pressed: true })).toBeNull();
    expect(button("Choose the orientation first").disabled).toBe(true);
    await during(async () => (pick("In front", "Green"), await kit.settle()));
    const hold = { top: "D", front: "F" } as const;
    expect(kit.view.hold).toEqual(hold);
    tap("Start");
    act(() => kit.clock.advance(200));
    expect(text()).toContain("Yellow on top, green in front");
    act(() => kit.turn(turnsOf(ALGS.get(CORNER)!, hold)));
    await during(() => kit.finish());
    expect(kit.result.pair.case).toBe(CORNER);
    expect(text()).toContain(`Solving orientation: yellow on top, green in front. If you used another orientation, ${kit.result.pair.letters} is wrong`);
  });

  test("not a pair: what happened, and one tap to try again", async () => {
    const { kit } = await show();
    await during(() => kit.take(["R", "U"]));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Not a pair");
    expect(text()).toContain("This changes 6 corners and 7 edges.");
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
    tap("Try again");
    act(() => kit.clock.advance(200));
    expect(said()).toBe("Go.");
  });

  test("a lost connection: says so, keeps the turns, and one tap connects and starts", async () => {
    const { kit } = await show();
    act(() => kit.go());
    act(() => kit.turn(["R", "U"]));
    act(() => kit.device.end("lost"));
    expect(text()).toContain("The cube is not connected.");
    expect(text()).toContain("The cube reported 2 turns");
    tap("Connect and try again");
    act(() => kit.device.succeed());
    act(() => kit.clock.advance(200));
    expect(said()).toBe("Go.");
  });

  test("a pair that he wanted, and another one done", async () => {
    const { kit } = await show({ wanted: CORNER });
    const letters = kit.view.wanted!.letters;
    expect(text()).toContain(`You want to add ${letters}`);
    await during(() => kit.take(undo(kit.turnsFor(CORNER))));
    const other = kit.result.pair.letters;
    expect(text()).toContain(`! You wanted ${letters}, but this is ${other}, its inverse. Save it as ${other}, or tap Again.`);
  });

  test("one that he has: says so, with nothing to save", async () => {
    const { kit } = await show({ prepare: (db) => addAlgorithm(db, cube, { source: "typed", case: CORNER, text: ALGS.get(CORNER)! }) });
    await during(() => kit.take(kit.turnsFor(CORNER)));
    expect(text()).toContain(`already saved for ${kit.result.pair.letters}`);
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
    button("Add another");
  });

  test("others for the pair stay, and he says which is the main one", async () => {
    const { kit } = await show({ prepare: (db) => addAlgorithm(db, cube, { source: "typed", case: CORNER, text: `${ALGS.get(CORNER)} (R U R' U')6` }) });
    await during(() => kit.take(kit.turnsFor(CORNER)));
    const { letters } = kit.result.pair;
    expect(screen.getByRole("heading", { name: `${letters} has 1 algorithm already` })).toBeTruthy();
    const group = within(screen.getByRole("group", { name: "Main algorithm" }));
    expect(group.getAllByRole("button").map((each) => each.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    fireEvent.click(group.getByRole("button", { name: "The new one" }));
    await look();
    tap(`Save ${letters}`);
    await during(() => kit.settle());
    expect(text()).toContain(`It is the main algorithm for ${letters}.`);
  });

  test("Again and Home ask before a finished one is lost", async () => {
    const { kit, leaveAnyway } = await show();
    await during(() => kit.take(kit.turnsFor(CORNER)));
    tap("Again");
    expect(screen.getByRole("alertdialog").textContent).toContain("It is not saved.");
    expect(button("Again").closest("[inert]")).not.toBeNull();
    tap("Keep it");
    tap("Home");
    expect(leaveAnyway).not.toHaveBeenCalled();
    tap("Lose it and leave");
    expect(leaveAnyway).toHaveBeenCalledTimes(1);
  });
});

test("what is said about everything that is not a pair", () => {
  const stage = (does: object) => ({ name: "other", does, buffers: { corner: "UFR", edge: "UF" } }) as Extract<Stage, { name: "other" }>;
  const what = (does: object) => otherWords(stage(does)).what;
  expect(what({ kind: "nothing" })).toBe("Every piece is back where it was.");
  expect(what({ kind: "misses-buffer", pieces: "edge", cycle: ["UB", "UR", "UL"] })).toBe("This cycles three edges, UB → UR → UL, but not your buffer UF.");
  expect(what({ kind: "in-place", twistedCorners: ["UBL", "UFR"], flippedEdges: [] })).toBe("Every piece is in its place, but UBL and UFR are twisted.");
  expect(what({ kind: "in-place", twistedCorners: ["UBL", "UFR"], flippedEdges: ["UB", "UF"] })).toBe("Every piece is in its place, but UBL and UFR are twisted, and UB and UF are flipped.");
  expect(what({ kind: "other", corners: 1, edges: 4 })).toBe("This changes 1 corner and 4 edges. A pair changes three of one kind.");
});

/** The whole app, with the real Bluetooth library and browser clock. */
describe("in the app", () => {
  let gan: FakeGanCube;
  beforeEach(async () => {
    history.pushState(null, "", "/");
    localStorage.clear();
    globalThis.indexedDB = new IDBFactory();
    const db = await openDatabase();
    await declineBuiltIn(db);
    await answerQuestions(db);
    db.close();
    vi.useFakeTimers();
    gan = new FakeGanCube(4, cube, { canListen: false });
    gan.connectMs = 5;
    Object.defineProperty(navigator, "bluetooth", { configurable: true, value: Object.assign(new FakeBluetooth(async () => gan.device), { getAvailability: async () => true }) });
  });
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const reloadAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  const algorithm = turnsOf(ALGS.get(CORNER)!, HOLD);
  const atHome = () => screen.queryByRole("link", { name: "Add an algorithm" }) !== null;

  async function open(address = "/#add") {
    history.replaceState(null, "", address);
    render(<StrictMode><App /></StrictMode>);
    await pass(300);
  }
  async function connect() {
    tap("Connect and start");
    await pass(100);
    fireEvent.change(screen.getByRole("textbox", { name: "MAC address" }), { target: { value: FAKE_MAC } });
    tap("Connect");
    await pass(1500);
    expect(said()).toBe("Go.");
  }
  async function turnAll(moves = algorithm) {
    for (const move of moves) {
      act(() => gan.turn(move));
      await pass(60);
    }
  }
  /** How often the cube is asked in 30 seconds. Every 5 seconds, if the regular checks run. */
  async function asked() {
    const { asked: before } = gan;
    await pass(30_000);
    return gan.asked - before;
  }

  test("from home to a saved one, then practice asks just that pair, with the same cube", async () => {
    await open("/");
    fireEvent.click(screen.getByRole("link", { name: "Add an algorithm" }));
    await pass(300);
    await connect();
    await turnAll();
    expect(reloadAsks()).toBe(false);
    tap("Done");
    await pass(1000);
    expect(reloadAsks()).toBe(true);
    const letters = said()!.slice(8, 10);
    // Back asks, and back again keeps it.
    history.back();
    await pass(200);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(location.hash).toBe("#add");
    history.back();
    await pass(200);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    tap(`Save ${letters}`);
    await pass(500);
    expect(reloadAsks()).toBe(false);
    // What he had picked by hand before.
    localStorage.setItem(CHOICE_KEY, JSON.stringify({ kind: "edge", which: "picked", picked: { corner: ["UFR>UBL>FDR"], edge: ["UF>UB>UR"] }, size: 10 }));
    const choice = localStorage.getItem(CHOICE_KEY);
    tap(`Practise ${letters}`);
    await pass(500);
    expect(location.hash).toMatch(/^#practice\/UFR-/);
    expect(screen.getByRole("heading", { name: `Only ${letters}` })).toBeTruthy();
    button("Start: 1 pair");
    expect(localStorage.getItem(CHOICE_KEY)).toBe(choice);
    expect(gan.connection).toBe(1);
    history.back();
    await pass(500);
    expect(atHome()).toBe(true);
    const db = await Promise.all([openDatabase(), pass(50)]).then(([opened]) => opened);
    const saved = await Promise.all([listAlgorithms(db), pass(50)]).then(([all]) => all);
    expect(saved).toMatchObject([{ case: CORNER, source: "cube", faceTurns: algorithm, hold: HOLD }]);
    db.close();
  });

  test.each([
    ["Cancel, then Home", async () => (tap("Cancel"), await pass(50), tap("Home"))],
    ["back twice", async () => (history.back(), await pass(200), history.back())],
    ["another address, twice", async () => ((location.hash = ""), await pass(200), history.back())],
  ])("leaving in the middle by %s: the regular checks run again", async (_, go) => {
    await open();
    await connect();
    await turnAll(algorithm.slice(0, 3));
    expect(await asked()).toBe(0);
    await go();
    await pass(500);
    expect(atHome()).toBe(true);
    expect(await asked()).toBe(6);
  });

  test("closing the app in the middle leaves no timer and no connection", async () => {
    await open();
    await connect();
    await turnAll(algorithm.slice(0, 3));
    cleanup();
    // The Bluetooth library keeps its own limit for connecting, 25 seconds, even once connected.
    await pass(26_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(gan.gatt.connected).toBe(false);
  });

  test("from a pair under Algorithms: the page says which one is wanted, also after a reload", async () => {
    vi.useRealTimers();
    history.replaceState(null, "", "/#algorithms");
    render(<App />);
    await waitFor(() => expect(document.querySelector("[data-case]")).not.toBeNull(), { timeout: 8000 });
    // Finding something by its role takes long with hundreds of rows on the page.
    fireEvent.click(document.querySelector<HTMLElement>(`[data-case="${CORNER}"]`)!);
    const heading = document.querySelector(".library [aria-label^='Pair'] h2")!.textContent!.slice(5);
    fireEvent.click(screen.getByText(`Do ${heading} on the cube`));
    await screen.findByText(`You want to add ${heading}`);
    expect(location.hash).toMatch(/^#add\/UFR-/);
    cleanup();
    render(<App />);
    await screen.findByText(`You want to add ${heading}`);
    history.back();
    await screen.findByRole("link", { name: "Add an algorithm" });
  }, 30_000);
});