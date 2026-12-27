// @vitest-environment jsdom
// The pages of the app, and what stays the same between them. The cube, its address and all data are made up.
import { act, cleanup, configure, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { IDBDatabase, IDBFactory } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../src/app/App";
import * as browser from "../src/app/browser";
import { detailHere, usePages } from "../src/app/pages";
import { Shared, STORAGE_SLOW_MS } from "../src/app/shared";
import { TAB_KEY } from "../src/app/TimerPage";
import { loadCube } from "../src/cube/state";
import { declineBuiltIn } from "../src/storage/builtIn";
import { DATABASE_NAME, STEPS, openDatabase } from "../src/storage/database";
import { FakeBluetooth } from "./fake-browser";
import { FAKE_MAC, FakeGanCube } from "./fake-gan-cube";
import { drawHeld, picture } from "./picture-kit";
import { answerQuestions } from "./storage-helpers";

// Finding something by its role takes long with hundreds of rows on the page, and longer on a busy machine.
configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });

const puzzle = await loadCube();

let opened: browser.OpenLab[];
beforeEach(async () => {
  history.pushState(null, "", "/");
  localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
  // As after removing the built-in algorithms. The first visit is in built-in.test.tsx.
  const db = await openDatabase();
  await declineBuiltIn(db);
  await answerQuestions(db);
  db.close();
  opened = [];
  const { openLab } = browser;
  vi.spyOn(browser, "openLab").mockImplementation((cube) => (opened.push(openLab(cube)), opened.at(-1)!));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "bluetooth");
  Reflect.deleteProperty(navigator, "wakeLock");
});

const always = () => true;
const show = () => render(<StrictMode><App /></StrictMode>);
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const tap = (name: string) => fireEvent.click(button(name));
/** The menu is always in the page here, because the tests have no styles. */
const home = async () => {
  const link = await screen.findByRole("link", { name: "Lab" });
  await waitFor(() => expect(location.hash).toBe(""));
  return link;
};
const lab = () => screen.findByRole("navigation", { name: "Lab sections" });
const TITLES = { practice: "Alg training", algorithms: "Algorithms", add: "Add an algorithm" };
type Coming = keyof typeof TITLES;
const COMING = Object.keys(TITLES) as Coming[];
/** By the page's Home button. Alg training is on the home page itself, so there it is back. */
const goHome = (page: string) => {
  if (page === "practice") return history.back();
  tap({ lab: "Home, leave the Lab", algorithms: "Home, leave Algorithms" }[page] ?? "Home");
};
const chip = () => screen.getByRole("button", { name: /cube|Connecting/i }).textContent;
const ready = async (page: Coming) => {
  if (page === "algorithms") return void (await screen.findByRole("navigation", { name: "Sections" }));
  // There are no algorithms saved here.
  await screen.findByText(page === "practice" ? /There are no algorithms for corners here/ : /It does not have to be solved/);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(TITLES[page]);
};
const arrive = (page: "lab" | Coming) => (page === "lab" ? lab() : ready(page));
/** As when a bookmark is opened, or an address typed, while the app is open. */
const address = (page: string) => void (location.hash = page);
const question = () => screen.queryByRole("alertdialog");
const state = () => opened.at(-1)!.lab.getState();
const pause = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));

async function openLab() {
  fireEvent.click(await home());
  await lab();
}
async function record() {
  tap("Use simulated cube");
  await waitFor(() => button("Start recording"));
  tap("Start recording");
  await waitFor(() => expect(state().recording.status).toBe("recording"));
}
/** The next tap on Connect cube finds this made-up one. */
function useCube() {
  const cube = new FakeGanCube(4, puzzle, { canListen: false });
  cube.connectMs = 5;
  const choose = vi.fn(async () => cube.device);
  const value = Object.assign(new FakeBluetooth(choose), { getAvailability: async () => true });
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value });
  return { cube, choose };
}
async function connect() {
  tap("Connect cube");
  fireEvent.change(await screen.findByRole("textbox", { name: "MAC address" }), { target: { value: FAKE_MAC } });
  tap("Connect");
  await waitFor(() => expect(state().cube.sync).toBe("synced"), { timeout: 3000 });
}

describe("getting to a page and back", () => {
  test.each(["lab", ...COMING] as const)("a bookmark to #%s: back and Home lead home, and a reload and forward come back", async (page) => {
    history.replaceState(null, "", `/#${page}`);
    const { length } = history;
    show();
    await arrive(page);
    expect(history.length).toBe(length + 1);
    // A reload keeps the entries.
    cleanup();
    show();
    await arrive(page);
    expect(history.length).toBe(length + 1);
    history.back();
    await home();
    expect(location.hash).toBe("");
    history.forward();
    await arrive(page);
    goHome(page);
    await home();
    expect(location.hash).toBe("");
    expect(history.length).toBe(length + 1);
  });

  test("an address typed at home needs no second home page before it", async () => {
    show();
    await home();
    const { length } = history;
    address("practice");
    await ready("practice");
    expect(history.length).toBe(length + 1);
    history.back();
    await home();
  });

  test("an address typed on another page has home before it too", async () => {
    show();
    await openLab();
    address("practice");
    await ready("practice");
    history.back();
    await home();
    expect(location.hash).toBe("");
    history.back();
    await lab();
  });

  test("the same address again changes nothing, and back still leads home", async () => {
    show();
    await openLab();
    location.replace("#lab");
    await pause(20);
    await lab();
    history.back();
    await home();
  });

  test("an unknown address shows home", async () => {
    history.replaceState(null, "", "/#synthetic");
    show();
    await screen.findByRole("link", { name: "Lab" });
  });

  test("a double tap on Home goes back once", async () => {
    show();
    await openLab();
    const back = vi.spyOn(history, "back");
    tap("Home, leave the Lab");
    tap("Home, leave the Lab");
    await home();
    expect(back).toHaveBeenCalledTimes(1);
  });

  test("the app opens on Solve, where without a cube it only offers to connect one, and then on what was used last", async () => {
    useCube();
    show();
    await home();
    expect(button("Solve").getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(document.querySelector("main")!.textContent).toMatch(/^Connect cube/));
    expect(screen.queryByRole("button", { name: "Edges" })).toBeNull();
    tap("Alg training");
    await ready("practice");
    cleanup();
    show();
    await ready("practice");
  });

  test("the menu reaches every page", async () => {
    localStorage.setItem(TAB_KEY, "algs");
    show();
    await home();
    await ready("practice");
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["#", "#statistics", "#algorithms", "#add", "#lab", "#algorithms/settings", "./mollerz.html", "#algorithms"]);
    const menu = () => screen.getByRole("navigation", { name: "Menu" });
    for (const [name, arrived] of [["Algorithms", () => ready("algorithms")], ["Add an algorithm", () => ready("add")], ["Lab", lab], ["Settings", () => screen.findByRole("heading", { level: 1, name: "Settings" })]] as const) {
      tap("Menu");
      expect([location.hash, menu().dataset.open]).toEqual(["#menu", "true"]);
      fireEvent.click(within(menu()).getByRole("link", { name }));
      await arrived();
      history.back();
      await home();
      expect(menu().dataset.open).toBe("false");
    }
  });

  test("back closes the menu, and solving is one tap away and kept", async () => {
    show();
    await home();
    tap("Menu");
    history.back();
    await home();
    expect(screen.getByRole("navigation", { name: "Menu" }).dataset.open).toBe("false");
    tap("Alg training");
    tap("Solve");
    await openLab();
    goHome("lab");
    await home();
    expect(button("Solve").getAttribute("aria-pressed")).toBe("true");
    // Its old address is always alg training.
    address("practice");
    await ready("practice");
  });
});

describe("beforeLeave", () => {
  test("asks the newest check first, stops at the first no, and forgets one that has ended", async () => {
    const { result } = renderHook(() => usePages(always));
    const asked: string[] = [];
    let mayGo = false;
    const add = (name: string) => result.current.beforeLeave(() => (asked.push(name), mayGo));
    act(() => result.current.open("add"));
    add("page");
    const endDialog = add("dialog");
    act(() => result.current.leave());
    expect(asked).toEqual(["dialog"]);
    endDialog();
    act(() => result.current.leave());
    expect(asked).toEqual(["dialog", "page"]);
    expect(location.hash).toBe("#add");
    mayGo = true;
    act(() => result.current.leave());
    await waitFor(() => expect(result.current.page).toBe("home"));
  });

  test("goTo puts another page in place of this one, asks nobody, and back leads home", async () => {
    const { result } = renderHook(() => usePages(always));
    act(() => result.current.open("algorithms"));
    result.current.beforeLeave(() => false);
    const { length } = history;
    act(() => result.current.goTo("add", "UFR-UBL-FDR"));
    expect([result.current.page, location.hash, detailHere(), history.length]).toEqual(["add", "#add/UFR-UBL-FDR", "UFR-UBL-FDR", length]);
    act(() => result.current.goTo("practice"));
    expect([result.current.page, detailHere()]).toEqual(["practice", null]);
    act(() => result.current.leaveAnyway());
    await waitFor(() => expect(result.current.page).toBe("home"));
    // Nothing to replace there.
    act(() => result.current.goTo("add"));
    expect(result.current.page).toBe("home");
  });

  test("leaveAnyway asks nobody", async () => {
    const { result } = renderHook(() => usePages(always));
    const check = vi.fn(() => false);
    act(() => result.current.open("add"));
    result.current.beforeLeave(check);
    act(() => result.current.leaveAnyway());
    await waitFor(() => expect(result.current.page).toBe("home"));
    expect(check).not.toHaveBeenCalled();
  });

  // jsdom does not report this move, so say it as Chromium does.
  test("the same address again replaces the entry, which gets its number back", () => {
    const { result } = renderHook(() => usePages(always));
    act(() => result.current.open("add"));
    const { length } = history;
    const numbered: unknown = history.state;
    history.replaceState(null, "", "#add");
    act(() => void window.dispatchEvent(new PopStateEvent("popstate", { state: null })));
    expect(history.state).toEqual(numbered);
    expect(history.length).toBe(length);
  });
});

describe("leaving with an unsaved recording", () => {
  const ways: [string, () => void][] = [
    ["Home", () => tap("Home, leave the Lab")],
    ["back", () => history.back()],
    ["another address", () => address("practice")],
    ["the home page's address", () => address("")],
  ];
  test.each(ways)("by %s: asks, staying keeps it, and leaving drops it", async (_, go) => {
    show();
    await openLab();
    await record();
    for (let round = 0; round < 2; round++) {
      go();
      await waitFor(() => expect(question()).not.toBeNull());
      await waitFor(() => expect(location.hash).toBe("#lab"));
      await pause(20);
      tap("Stay here");
      expect(question()).toBeNull();
      expect(state().recording.status).toBe("recording");
    }
    go();
    await waitFor(() => expect(question()).not.toBeNull());
    await waitFor(() => expect(location.hash).toBe("#lab"));
    tap("Leave and lose it");
    await home();
    expect(location.hash).toBe("");
    expect(state().recording.status).toBe("none");
  });

  test("by forward, to an address typed before", async () => {
    show();
    await openLab();
    await record();
    address("practice");
    await waitFor(() => expect(question()).not.toBeNull());
    await waitFor(() => expect(location.hash).toBe("#lab"));
    tap("Stay here");
    history.forward();
    await waitFor(() => expect(question()).not.toBeNull());
    await waitFor(() => expect(location.hash).toBe("#lab"));
    tap("Leave and lose it");
    await home();
  });

  test("the question does not say that the cube is disconnected", async () => {
    show();
    await openLab();
    await record();
    tap("Home, leave the Lab");
    expect(question()!.textContent).toContain("Leaving the Lab throws it away.");
    expect(question()!.textContent).not.toMatch(/disconnect/);
  });
});

describe("one cube for all pages", () => {
  test("connected in the Lab, it is the same connection on every page and back in the Lab", async () => {
    const { cube, choose } = useCube();
    show();
    await openLab();
    await connect();
    act(() => cube.turn("R"));
    let from = "lab";
    for (const page of COMING) {
      goHome(from);
      from = page;
      await home();
      address(page);
      await ready(page);
      if (page === "practice") expect(chip()).toBe("✓ Cube connected");
      if (page === "add") expect(screen.getByRole("status", { name: "Cube status" }).textContent).toContain("Connected and in sync");
    }
    act(() => cube.turn("U"));
    tap("Home");
    await openLab();
    expect(screen.getByRole("status", { name: "Cube status" }).textContent).toContain("Connected and in sync");
    await waitFor(() => expect(picture()).toBe(drawHeld(puzzle, cube.facelets, { top: "U", front: "L" })));
    expect(state().cube).toMatchObject({ moveCount: 2, discontinuities: 0 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect([cube.connection, choose.mock.calls.length]).toEqual([1, 1]);
    expect(opened).toHaveLength(1);
    tap("Disconnect");
    await waitFor(() => expect(cube.gatt.connected).toBe(false));
  });

  test("home connects a cube, says so, notices when it is lost, and can disconnect it", async () => {
    const { cube } = useCube();
    localStorage.setItem(TAB_KEY, "algs");
    show();
    await home();
    await waitFor(() => expect(chip()).toBe("Connect cube"));
    await connect();
    // The rest about the connection closes by itself.
    await home();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(chip()).toBe("✓ Cube connected");
    act(() => cube.gatt.disconnect());
    await waitFor(() => expect(chip()).toBe("Connect cube"));
    tap("Connect cube");
    await waitFor(() => expect(chip()).toBe("✓ Cube connected"));
    await home();
    tap("✓ Cube connected");
    tap("Disconnect");
    await waitFor(() => expect(cube.gatt.connected).toBe(false));
    tap("Close");
    await home();
    expect(chip()).toBe("Connect cube");
  });

  test("closing the app lets go of it", async () => {
    const { cube } = useCube();
    show();
    await openLab();
    await connect();
    cleanup();
    await waitFor(() => expect(cube.gatt.connected).toBe(false));
  });

  test("a cube can be connected on another page, where back closes the address prompt first", async () => {
    const { cube } = useCube();
    history.replaceState(null, "", "/#add");
    show();
    await ready("add");
    tap("Connect cube");
    const field = () => screen.findByRole<HTMLInputElement>("textbox", { name: "MAC address" });
    fireEvent.change(await field(), { target: { value: "AA:BB:CC" } });
    // Nothing behind it can be used, and the focus is in it.
    expect(button("Home").closest("[inert]")).not.toBeNull();
    expect((await field()).closest("[inert]")).toBeNull();
    expect(document.activeElement).toBe(await field());
    history.back();
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "MAC address" })).toBeNull());
    await waitFor(() => expect(location.hash).toBe("#add"));
    expect(document.querySelector("[inert]")).toBeNull();
    expect(screen.getByRole("status", { name: "Cube status" }).textContent).toContain("Connecting cancelled");
    tap("Connect cube");
    expect((await field()).value).toBe("AA:BB:CC");
    fireEvent.change(await field(), { target: { value: "wrong" } });
    tap("Connect");
    expect(screen.getByRole("dialog").textContent).toContain("That is not a MAC address");
    fireEvent.change(await field(), { target: { value: FAKE_MAC } });
    tap("Connect");
    await waitFor(() => expect(state().cube.sync).toBe("synced"), { timeout: 3000 });
    expect(document.querySelector("[inert]")).toBeNull();
    const { connection } = cube;
    tap("Home");
    await openLab();
    expect(cube.connection).toBe(connection);
    expect(state().connection.status).toBe("connected");
  });

  test("without Web Bluetooth, another page says where it works and offers nothing that cannot", async () => {
    history.replaceState(null, "", "/#add");
    show();
    await ready("add");
    const status = screen.getByRole("status", { name: "Cube status" }).textContent;
    expect(status).toContain("This browser cannot connect to a cube");
    expect(status).not.toContain("simulated");
    expect(screen.queryByRole("button", { name: "Connect cube" })).toBeNull();
    tap("Home");
    await home();
    await screen.findByText(/This browser cannot connect to a cube/);
  });

  test("the simulated cube goes when the Lab is left, so it never passes for a real one", async () => {
    show();
    await openLab();
    tap("Use simulated cube");
    await waitFor(() => button("Disconnect"));
    tap("Home, leave the Lab");
    await home();
    expect(state().connection).toMatchObject({ kind: null, status: "disconnected" });
    await openLab();
    button("Use simulated cube");
  });

  test("a notice that was closed in the Lab does not come back, but a new break does", async () => {
    const { cube } = useCube();
    show();
    await openLab();
    await connect();
    const lose = async () => {
      act(() => cube.gatt.disconnect());
      await waitFor(() => button("Connect cube"));
      tap("Connect cube");
      await waitFor(() => expect(state().cube.sync).toBe("synced"), { timeout: 3000 });
    };
    await lose();
    const notice = () => screen.getByRole("alert", { name: "Tracking notice" }).textContent;
    expect(notice()).toContain("may be missing");
    tap("Close tracking notice");
    tap("Home, leave the Lab");
    await openLab();
    expect(notice()).toBe("");
    tap("Home, leave the Lab");
    await home();
    address("add");
    await ready("add");
    await lose();
    tap("Home");
    await openLab();
    expect(notice()).toContain("may be missing");
    expect(notice()).not.toContain("breaks so far");
  });
});

test("the screen is kept awake only on pages that use the cube", async () => {
  let held = 0;
  const request = async () => {
    held++;
    return Object.assign(new EventTarget(), { released: false, async release(this: { released: boolean }) {
      if (!this.released) held--;
      this.released = true;
    } });
  };
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
  useCube();
  show();
  await openLab();
  await connect();
  await waitFor(() => expect(held).toBe(1));
  tap("Home, leave the Lab");
  await home();
  await waitFor(() => expect(held).toBe(1));
  for (const [page, count] of [["algorithms", 0], ["add", 1]] as const) {
    address(page);
    await ready(page);
    await waitFor(() => expect(held).toBe(count));
    await pause(20);
    expect(held).toBe(count);
    goHome(page);
    await home();
    await waitFor(() => expect(held).toBe(1));
  }
});

test("no listener, timer or request is left after leaving a page, or doubled after opening each ten times", async () => {
  const listeners = new Map<string, number>();
  for (const target of [window, document]) {
    const { addEventListener, removeEventListener } = target;
    // Those of the test tools and React stay, so only the difference counts.
    const known = new Set<unknown>();
    const count = (type: string, by: number) => listeners.set(type, (listeners.get(type) ?? 0) + by);
    vi.spyOn(target, "addEventListener").mockImplementation((type: string, listener: unknown, options?: unknown) => {
      if (!known.has(listener)) count(type, 1);
      known.add(listener);
      addEventListener.call(target, type, listener as EventListener, options as boolean);
    });
    vi.spyOn(target, "removeEventListener").mockImplementation((type: string, listener: unknown, options?: unknown) => {
      if (known.delete(listener)) count(type, -1);
      removeEventListener.call(target, type, listener as EventListener, options as boolean);
    });
  }
  vi.useFakeTimers();
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const { cube } = useCube();
  localStorage.setItem(TAB_KEY, "algs");
  show();
  await pass(100);
  fireEvent.click(screen.getByRole("link", { name: "Lab" }));
  await pass(100);
  tap("Connect cube");
  await pass(1000);
  fireEvent.change(screen.getByRole("textbox", { name: "MAC address" }), { target: { value: FAKE_MAC } });
  tap("Connect");
  await pass(1000);
  tap("Home, leave the Lab");
  await pass(1000);
  const measure = async () => {
    screen.getByRole("link", { name: "Lab" });
    const { asked } = cube;
    await pass(30_000);
    return { asked: cube.asked - asked, timers: vi.getTimerCount(), listeners: Object.fromEntries([...listeners].filter(([, n]) => n > 0)) };
  };
  const before = await measure();
  // One check every 5 seconds, for the connection.
  expect(before.asked).toBe(6);
  for (const page of ["lab", ...COMING]) {
    for (let i = 0; i < 10; i++) {
      address(page);
      await pass(100);
      expect(location.hash).toBe(`#${page}`);
      goHome(page);
      await pass(100);
    }
    expect(await measure(), page).toEqual(before);
  }
  expect(opened.at(-1)!.lab.getState().connection.status).toBe("connected");
  cleanup();
  await pass(100);
  expect(vi.getTimerCount()).toBe(0);
  expect(listeners.get("visibilitychange")).toBe(0);
  expect(listeners.get("popstate")).toBe(0);
});

test("the screen is kept awake also if the first page is opened by its address", async () => {
  const request = vi.fn(async () => Object.assign(new EventTarget(), { released: false, release: async () => {} }));
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
  // What a page that does not use the cube says before the cube is made still counts afterwards.
  const shared = new Shared();
  shared.setCubeUsed(false);
  shared.needCube();
  await waitFor(() => expect(shared.getState().cube).not.toBeNull());
  shared.getState().cube!.lab.actions.startSimulatedCube();
  await waitFor(() => expect(shared.getState().cube!.lab.getState().connection.status).toBe("connected"));
  await pause(20);
  expect(request).not.toHaveBeenCalled();
  shared.setCubeUsed(true);
  expect(request).toHaveBeenCalledTimes(1);
  shared.close();
});

test("what arrives after the app was closed is let go", async () => {
  const close = vi.spyOn(IDBDatabase.prototype, "close");
  const shared = new Shared();
  shared.needCube();
  shared.needDatabase();
  shared.close();
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  await pause(50);
  expect(shared.getState()).toMatchObject({ cube: null, db: null, storageProblem: null });
  expect(opened).toEqual([]);
});

describe("the saved data", () => {
  test("is opened once, for all pages", async () => {
    const open = vi.spyOn(indexedDB, "open");
    localStorage.setItem(TAB_KEY, "algs");
    show();
    await ready("practice");
    // React closes and opens everything once more, to check that it can.
    const { length } = open.mock.calls;
    expect(length).toBeLessThanOrEqual(2);
    await openLab();
    tap("Home, leave the Lab");
    await home();
    for (const page of [...COMING, ...COMING]) {
      address(page);
      await ready(page);
      goHome(page);
      await home();
    }
    expect(open).toHaveBeenCalledTimes(length);
    const close = vi.spyOn(IDBDatabase.prototype, "close");
    cleanup();
    expect(close).toHaveBeenCalledTimes(1);
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(DATABASE_NAME);
      request.onsuccess = () => resolve();
      request.onblocked = () => reject(new Error("still open"));
    });
  });

  test("says why it cannot be opened, can be tried again, and the Lab works without it", async () => {
    vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
      throw new DOMException("synthetic", "SecurityError");
    });
    history.replaceState(null, "", "/#algorithms");
    render(<App />);
    expect((await screen.findByText(/not letting the app save data/)).closest("[role=alert]")).not.toBeNull();
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
    tap("Try again");
    await ready("algorithms");
    tap("Home, leave Algorithms");
    await openLab();
    tap("Use simulated cube");
    await waitFor(() => button("Disconnect"));
  });

  test("in use by another tab that does not answer: says what to do on each page, and goes on by itself", async () => {
    // Made up: the database as the version before this one left it, in a tab that never lets go.
    globalThis.indexedDB = new IDBFactory();
    const old = await openDatabase({ steps: STEPS.slice(0, 1) });
    await declineBuiltIn(old);
    await answerQuestions(old);
    old.onversionchange = null;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(<App />);
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    await pass(STORAGE_SLOW_MS - 100);
    screen.getByText("Opening your saved data…");
    expect(screen.queryByText(/still open in another tab/)).toBeNull();
    await pass(200);
    expect(screen.getByText(/still open in another tab/).closest("[role=alert]")).not.toBeNull();
    screen.getByText(/Do not clear the site's data/);
    tap("Alg training");
    screen.getByText(/still open in another tab/);
    vi.useRealTimers();
    old.close();
    await ready("practice");
    expect(screen.queryByText(/still open in another tab/)).toBeNull();
  });

  test("a problem stays on the screen until he tries again, also on another page", async () => {
    const open = vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
      throw new DOMException("synthetic", "SecurityError");
    });
    render(<App />);
    await screen.findByText(/not letting the app save data/);
    tap("Alg training");
    await pause(50);
    screen.getByText(/not letting the app save data/);
    expect(open).toHaveBeenCalledTimes(1);
    tap("Try again");
    await ready("practice");
  });

  test("is let go before the browser freezes the tab, and opened again after, but not in a round or with unsaved work", async () => {
    history.replaceState(null, "", "/#algorithms");
    render(<App />);
    await ready("algorithms");
    const close = vi.spyOn(IDBDatabase.prototype, "close");
    const tell = (name: string) => act(async () => void document.dispatchEvent(new Event(name)));
    const unsaved = (event: Event) => event.preventDefault();
    window.addEventListener("beforeunload", unsaved);
    await tell("freeze");
    window.removeEventListener("beforeunload", unsaved);
    expect(close).not.toHaveBeenCalled();
    await tell("freeze");
    expect(close).toHaveBeenCalledTimes(1);
    await tell("resume");
    await ready("algorithms");

    const shared = new Shared();
    const stop = shared.followFreezing();
    shared.needDatabase();
    await waitFor(() => expect(shared.getState().db).not.toBeNull());
    shared.inRound = true;
    await tell("freeze");
    expect(shared.getState().db).not.toBeNull();
    stop();
    shared.close();
  });

  test("asks for a reload if it belongs to a newer version", async () => {
    await new Promise<void>((resolve) => {
      const request = indexedDB.open(DATABASE_NAME, 99);
      request.onsuccess = () => (request.result.close(), resolve());
    });
    history.replaceState(null, "", "/#practice");
    show();
    await screen.findByText(/belongs to a newer version/);
    button("Reload the page");
    history.back();
    await home();
  });

  test("closed by another tab: says so on each page that needs it, keeps the cube, and the Lab goes on", async () => {
    const { cube } = useCube();
    show();
    await openLab();
    await connect();
    tap("Home, leave the Lab");
    await home();
    address("practice");
    await ready("practice");
    // Another tab with a newer version. It is not blocked, because this one lets go.
    await act(async () => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(DATABASE_NAME, 99);
        request.onsuccess = () => (request.result.close(), resolve());
        request.onblocked = () => reject(new Error("blocked"));
      });
    });
    await screen.findByText(/connection to the saved data was closed/);
    button("Reload the page");
    expect(screen.queryByText(/There are no algorithms for corners here/)).toBeNull();
    history.back();
    await home();
    address("algorithms");
    await screen.findByText(/connection to the saved data was closed/);
    tap("Home");
    await openLab();
    expect(screen.getByRole("status", { name: "Cube status" }).textContent).toContain("Connected and in sync");
    expect(cube.connection).toBe(1);
  });
});
