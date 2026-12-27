// @vitest-environment jsdom
// The Lab in the hold the owner uses, and changing it. The cube, its address and all data are made up.
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Hold } from "../src/algs/hold";
import { App } from "../src/app/App";
import * as browser from "../src/app/browser";
import { readCapture } from "../src/capture/file";
import type { QuarterTurn } from "../src/cube/moves";
import { loadCube } from "../src/cube/state";
import { openDatabase } from "../src/storage/database";
import { readSettings } from "../src/storage/settings";
import { Lab } from "../src/ui/lab/Lab";
import { createFakeHold, type FakeHold } from "../src/ui/lab/preview/fakeHold";
import { createFakeLab } from "../src/ui/lab/preview/fakeLab";
import { scenarios, turnFacelets } from "../src/ui/lab/preview/scenarios";
import { FakeBluetooth } from "./fake-browser";
import { FAKE_MAC, FakeGanCube } from "./fake-gan-cube";
import { drawHeld, picture } from "./picture-kit";

// Algorithms opens with all 818 built-in ones, which takes seconds on a busy machine. The usual limit is 1 second.
configure({ asyncUtilTimeout: 20_000 });
vi.setConfig({ testTimeout: 60_000 });

const puzzle = await loadCube();
const HIS: Hold = { top: "U", front: "L" };
const OWN: Hold = { top: "U", front: "F" };
const OTHER: Hold = { top: "R", front: "D" };

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const tap = (name: string | RegExp) => fireEvent.click(button(name));
const caption = () => document.querySelector("figcaption")!.textContent;
const choices = () => screen.queryByRole("group", { name: "Your solving orientation" });
const tab = (name: string) => fireEvent.click(document.querySelector(`[data-for=${name}]`)!);

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "bluetooth");
});

describe("the screens", () => {
  const show = (name: keyof typeof scenarios, hold: Hold | null) => {
    const lab = createFakeLab(scenarios[name], { turn: turnFacelets });
    const holding = createFakeHold(hold);
    render(<Lab lab={lab} holding={holding} />);
    return { lab, holding };
  };
  const rows = () => within(screen.getByRole("table")).getAllByRole("row").slice(1).map((row) => row.querySelector("th")!.textContent);

  test("the words name the hold that is shown", () => {
    const { holding } = show("connected", HIS);
    expect(caption()).toBe("Live cubeIts position is approximate. Wrong? Put white on top and orange in front, then tap Reset.");
    act(() => holding.choose(OTHER));
    expect(caption()).toContain("Put red on top and yellow in front");
    tap("Flat picture");
    expect(caption()).toBe("Live cubeTo compare, use this orientation: red on top and yellow in front.");
    expect(document.body.textContent).not.toContain("green in front");
  });

  test("before a cube is connected the picture already shows the hold", () => {
    show("empty", HIS);
    expect(picture()).toBe("UFLDBR");
    expect(caption()).toBe("No cube state yetShown with white on top and orange in front.");
  });

  test("turns are named in the hold, the cube's own names are beside them, and one line says so", () => {
    // R U R' U' F L' D B U R' F' D' L U' as the cube names them.
    show("connected", HIS);
    expect(rows()).toEqual(["U'", "F", "D'", "R'", "B' late", "U", "L", "D", "F'", "R", "U'", "B'", "U", "B"]);
    expect(screen.getByText("Last move").nextSibling?.textContent).toBe("U'");
    expect(screen.getAllByText(/^Turns are named for white on top and orange in front\./)).toHaveLength(1);
    tap("All events");
    const event = screen.getByText("Move R'").closest("li")!;
    expect(event.textContent).toContain("cube's name F'");
    expect(screen.getByText(/The cube's own names are beside them and in saved recordings/)).toBeTruthy();
  });

  test("where the names are the same nothing is said about them", () => {
    show("connected", OWN);
    expect(rows().slice(0, 3)).toEqual(["U'", "L", "D'"]);
    tap("All events");
    expect(document.body.textContent).not.toMatch(/Turns are named|cube's name [URFDLB]/);
  });

  test("the buttons of the simulated cube turn the face that is there in the picture", () => {
    const { lab } = show("simulated", HIS);
    tap("F, front face clockwise");
    expect(lab.calls).toEqual([["turnSimulatedCube", "L"]]);
    expect(screen.getByText("Last move").nextSibling?.textContent).toBe("F");
    expect(picture()).toBe(drawHeld(puzzle, lab.getState().cube.current!.facelets, HIS));
  });

  test("two taps reach each of the 24 holds, and the one in use is marked", () => {
    const { holding } = show("connected", HIS);
    const panel = document.querySelector("[data-panel=cube]")!;
    panel.scrollTop = 300;
    tap("Change orientation");
    const all = within(choices()!).getAllByRole("button");
    expect(all).toHaveLength(24);
    expect(all.filter((each) => each.getAttribute("aria-pressed") === "true").map((each) => each.getAttribute("aria-label"))).toEqual([
      "Orange in front, white on top",
    ]);
    tap("Green in front, white on top");
    expect(holding.chosen).toEqual([OWN]);
    expect(choices()).toBeNull();
    expect(document.activeElement).toBe(button("Change orientation"));
    expect(panel.scrollTop).toBe(0);
  });

  test("it can be left as it is, and another tab closes it", () => {
    const { holding } = show("connected", HIS);
    tap("Change orientation");
    tap("Keep it as it is");
    expect(choices()).toBeNull();
    tap("Change orientation");
    tab("log");
    expect(choices()).toBeNull();
    expect(holding.chosen).toEqual([]);
  });

  test("until the hold is known, no colour or turn is shown in a wrong one", () => {
    const { holding } = show("connected", null);
    expect(picture()).toBe("");
    expect(screen.queryByRole("table")).toBeNull();
    expect(button("Change orientation").disabled).toBe(true);
    act(() => holding.set({ hold: HIS, problem: "Synthetic problem." }));
    expect(picture()).toHaveLength(54);
    expect(screen.getByRole("status", { name: "Saved solving orientation" }).textContent).toBe("! Synthetic problem.");
  });
});

describe("made-up GAN cube on the real library, and the real controller", () => {
  let open: browser.OpenLab;
  let cube: FakeGanCube;
  let holding: FakeHold;
  let saved: Blob[];

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    saved = [];
    URL.createObjectURL = (made) => (saved.push(made as Blob), "blob:synthetic");
    URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    open.close();
  });
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const press = async (name: string | RegExp) => {
    tap(name);
    await pass(0);
  };
  const turn = async (moves: string) => {
    for (const move of moves.split(" ")) {
      cube.turn(move as QuarterTurn);
      await pass(150);
    }
  };
  async function connected(hold: Hold) {
    cube = new FakeGanCube(4, puzzle, { canListen: false });
    Object.defineProperty(navigator, "bluetooth", { configurable: true, value: new FakeBluetooth(async () => cube.device) });
    open = browser.openLab(puzzle);
    holding = createFakeHold(hold);
    render(<Lab lab={open.lab} holding={holding} />);
    await press("Connect cube");
    await pass(1000);
    fireEvent.change(screen.getByRole("textbox", { name: "MAC address" }), { target: { value: FAKE_MAC } });
    await press("Connect");
    await pass(1000);
  }
  async function textOf(blob: Blob) {
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsText(blob);
      void vi.advanceTimersByTimeAsync(100);
    });
    const result = readCapture(text);
    if (!result.ok) throw new Error(result.problems.join());
    return { text, capture: result.capture };
  }

  test("a live cube and a replay of it end in the same picture in two holds, only turned", async () => {
    await connected(HIS);
    await press("Start recording");
    await turn("R U F' L D B' R U' L' F");
    await pass(1500);
    const facelets = cube.facelets;
    const both = () => [OWN, HIS, OTHER].map((hold) => (act(() => holding.choose(hold)), picture()));
    const live = both();
    expect(live).toEqual([facelets, drawHeld(puzzle, facelets, HIS), drawHeld(puzzle, facelets, OTHER)]);
    expect(new Set(live).size).toBe(3);

    await press("Stop recording");
    await press("Save recording");
    await press("Save file");
    const { text } = await textOf(saved[0]);
    act(() => holding.choose(HIS));
    tab("replay");
    const file = Object.assign(new File([text], "synthetic.json"), { text: async () => text });
    fireEvent.change(screen.getByLabelText("Recording file"), { target: { files: [file] } });
    await pass(0);
    await press("Play");
    await pass(20_000);
    expect(screen.getByRole("status", { name: "Cube status" }).textContent).toContain("Replay finished");
    expect(both()).toEqual(live);
  });

  test("changing it while recording leaves the state, the sync, the requests and the recording alone", async () => {
    /** The same turns at the same times, with or without changes of the hold in between. */
    const run = async (change: (hold: Hold) => void) => {
      await connected(HIS);
      await press("Start recording");
      await turn("R U");
      change(OTHER);
      await turn("F' L");
      change(OWN);
      await pass(1500);
      change(HIS);
      await turn("D");
      await pass(1500);
      const asked = cube.asked;
      const { cube: state, log } = open.lab.getState();
      await press("Stop recording");
      await press("Save recording");
      await press("Save file");
      const { capture } = await textOf(saved.at(-1)!);
      return { asked, state, turns: log.events.flatMap((event) => (event.type === "move" ? [event.move] : [])), capture };
    };
    const change = (hold: Hold) => {
      const before = open.lab.getState();
      const { asked } = cube;
      tap("Change orientation");
      tap(new RegExp(`^${{ U: "White", R: "Red", F: "Green", D: "Yellow", L: "Orange", B: "Blue" }[hold.front]} in front, ${hold.top === "U" ? "white" : "red"} on top$`));
      expect(holding.getState().hold).toEqual(hold);
      expect(open.lab.getState()).toBe(before);
      expect(cube.asked).toBe(asked);
      expect(picture()).toBe(drawHeld(puzzle, cube.facelets, hold));
    };
    const changed = await run(change);
    cleanup();
    open.close();
    localStorage.clear();
    const plain = await run(() => {});
    expect(changed.turns).toEqual(["R", "U", "F'", "L", "D"]);
    expect(changed.state).toMatchObject({ sync: "synced", moveCount: 5, missedMoves: 0, discontinuities: 0 });
    expect([changed.asked, changed.turns]).toEqual([plain.asked, plain.turns]);
    expect(changed.capture.events.map((event) => event.type === "move" && event.move).filter(Boolean)).toEqual(changed.turns);
    expect(changed.capture.endState).toEqual(plain.capture.endState);
    expect(changed.capture.events.map(({ type }) => type).filter((type) => type !== "gyro")).toEqual(
      plain.capture.events.map(({ type }) => type).filter((type) => type !== "gyro"),
    );
    expect(JSON.stringify(changed.capture)).not.toMatch(/"(hold|top|front)"/);
  });
});

describe("in the app", () => {
  beforeEach(() => {
    history.pushState(null, "", "/#lab");
    localStorage.clear();
    globalThis.indexedDB = new IDBFactory();
  });
  const show = async () => {
    render(<StrictMode><App /></StrictMode>);
    await waitFor(() => expect(picture()).not.toBe(""));
  };
  const savedHold = async () => {
    const db = await openDatabase();
    const { settings, saved } = await readSettings(db);
    db.close();
    return saved.includes("hold") ? settings.hold : null;
  };
  const go = async (page: string) => {
    act(() => void (location.hash = page));
    await waitFor(() => expect(location.hash).toBe(`#${page}`));
  };

  test("starts in the usual hold, and a change is the same setting as in Algorithms, both ways", async () => {
    await show();
    expect(picture()).toBe("UFLDBR");
    expect(await savedHold()).toBeNull();
    tap("Change orientation");
    tap("Green in front, white on top");
    expect(picture()).toBe("URFDLB");
    await waitFor(async () => expect(await savedHold()).toEqual(OWN));

    await go("algorithms");
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    await screen.findByText("White on top and green in front");
    tap("Change: solving orientation");
    fireEvent.click(within(screen.getByRole("group", { name: "On top" })).getByRole("button", { name: "Yellow" }));
    fireEvent.click(within(screen.getByRole("group", { name: "In front" })).getByRole("button", { name: "Red" }));
    tap("Save");
    await screen.findByText("Yellow on top and red in front");
    await go("lab");
    await waitFor(() => expect(caption()).toContain("yellow on top and red in front"));
    cleanup();
    await show();
    expect(caption()).toContain("yellow on top and red in front");
  });

  test("without saved data the Lab works in the usual hold and says so, and the hold can still be changed", async () => {
    globalThis.indexedDB = undefined as unknown as IDBFactory;
    await show();
    const problem = () => screen.getByRole("status", { name: "Saved solving orientation" }).textContent;
    expect(problem()).toMatch(/^! This browser is not letting the app save data.*This is the usual solving orientation\.$/);
    expect(picture()).toBe("UFLDBR");
    tap("Change orientation");
    tap("Red in front, yellow on top");
    expect(caption()).toContain("yellow on top and red in front");
    expect(problem()).toContain("Your choice lasts until the app is closed or reloaded");
    tap("Use simulated cube");
    await waitFor(() => expect(picture()).toHaveLength(54));
    tap("R, right face clockwise");
    await waitFor(() => expect(screen.getByText("Last move").nextSibling?.textContent).toBe("R"));
  });

  test("back closes the choices first, and Home leaves at once", async () => {
    history.replaceState(null, "", "/");
    render(<StrictMode><App /></StrictMode>);
    const enter = async () => {
      fireEvent.click(await screen.findByRole("link", { name: "Open the Smart Cube Lab" }));
      await waitFor(() => expect(button("Change orientation").disabled).toBe(false));
      tap("Change orientation");
    };
    await enter();
    history.back();
    await waitFor(() => expect(choices()).toBeNull());
    await waitFor(() => expect(location.hash).toBe("#lab"));
    tap("Change orientation");
    tap("Home, leave the Lab");
    await screen.findByRole("link", { name: "Open the Smart Cube Lab" });
    await enter();
    tap("Keep it as it is");
    history.back();
    await screen.findByRole("link", { name: "Open the Smart Cube Lab" });
  });
});
