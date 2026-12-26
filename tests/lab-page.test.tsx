// @vitest-environment jsdom
// Getting in and out of the Lab, and what guards an unsaved recording. Everything is synthetic.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../src/app/App";
import { loadCube } from "../src/cube/state";
import { DOUBLE_TAP_MS } from "../src/ui/lab/taps";
import { FakeBluetooth } from "./fake-browser";
import { FakeGanCube } from "./fake-gan-cube";

await loadCube();

beforeEach(() => history.pushState(null, "", "/"));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "wakeLock");
});

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const tap = (name: string) => fireEvent.click(button(name));
const home = () => screen.findByRole("link", { name: "Open the Smart Cube Lab" });
const lab = () => screen.findByRole("button", { name: "Use simulated cube" });
const question = () => screen.queryByRole("alertdialog", { name: "Leave and lose the recording?" });
const recording = () => screen.queryByText(/● Recording/);
/** Whether the browser would ask before closing or reloading the page. */
const browserAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

async function openLab() {
  render(<StrictMode><App /></StrictMode>);
  fireEvent.click(await home());
  await lab();
}
async function startRecording() {
  tap("Use simulated cube");
  await waitFor(() => button("Start recording"));
  tap("Start recording");
  await waitFor(() => expect(recording()).toBeTruthy());
}

test("the Lab replaces the home page, and both Home and the back gesture lead back", async () => {
  await openLab();
  expect(location.hash).toBe("#lab");
  expect(screen.queryByRole("heading", { name: "Smart Cube Trainer" })).toBeNull();
  tap("Home, leave the Lab");
  await home();
  expect(location.hash).toBe("");
  fireEvent.click(await home());
  await lab();
  history.back();
  await home();
});

test("opened from a bookmark, back still leads to the home page", async () => {
  history.replaceState(null, "", "/#lab");
  const { length } = history;
  render(<StrictMode><App /></StrictMode>);
  await lab();
  expect(history.length).toBe(length + 1);
  cleanup();
  // A reload keeps the entry, so nothing is added.
  render(<StrictMode><App /></StrictMode>);
  await lab();
  expect(history.length).toBe(length + 1);
  history.back();
  await home();
});

test("a Lab that cannot load says so, with a way back", async () => {
  const state = await import("../src/cube/state");
  vi.spyOn(state, "loadCube").mockRejectedValue(new Error("synthetic"));
  history.pushState({ overHome: true }, "", "/#lab");
  render(<App />);
  await screen.findByText(/could not be loaded/);
  tap("Home");
  await home();
});

describe("with an unsaved recording", () => {
  test("the back gesture stays in the Lab and asks, and the recording goes on", async () => {
    await openLab();
    await startRecording();
    for (let time = 0; time < 2; time++) {
      history.back();
      await waitFor(() => expect(question()).toBeTruthy());
      await waitFor(() => expect(location.hash).toBe("#lab"));
      expect(document.activeElement).toBe(button("Stay here"));
      expect(document.querySelector(".lab-screen")!.hasAttribute("inert")).toBe(true);
      tap("Stay here");
      expect(question()).toBeNull();
      expect(recording()).toBeTruthy();
    }
  });

  test("Home asks too, and leaving anyway leaves", async () => {
    await openLab();
    await startRecording();
    tap("Home, leave the Lab");
    expect(question()).toBeTruthy();
    fireEvent.keyDown(button("Stay here"), { key: "Escape" });
    expect(question()).toBeNull();
    tap("Home, leave the Lab");
    tap("Leave and lose it");
    await home();
    expect(browserAsks()).toBe(false);
    fireEvent.click(await home());
    await lab();
    expect(recording()).toBeNull();
  });

  test("the browser is told to ask before a reload or closing, only while something is unsaved", async () => {
    URL.createObjectURL = () => "blob:synthetic";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await openLab();
    expect(browserAsks()).toBe(false);
    await startRecording();
    expect(browserAsks()).toBe(true);
    tap("Stop recording");
    await waitFor(() => button("Save recording"));
    expect(browserAsks()).toBe(true);
    tap("Save recording");
    tap("Save file");
    await waitFor(() => button("New recording"));
    // The browser does not say whether the file arrived, so it still asks.
    expect(browserAsks()).toBe(true);
    history.back();
    await screen.findByRole("alertdialog", { name: "Is the file in your downloads?" });
    await waitFor(() => expect(location.hash).toBe("#lab"));
    tap("Stay here");
    act(() => tap("New recording"));
    tap("Yes, it is there");
    await waitFor(() => button("Start recording"));
    expect(browserAsks()).toBe(false);
    history.back();
    await home();
  });
});

// From the review of SC-001E.
test("after leaving anyway once, the next Lab opens without the question and is guarded again", async () => {
  render(<App />);
  for (let round = 1; round <= 2; round++) {
    fireEvent.click(await home());
    await lab();
    expect(question(), `round ${round}: question at once`).toBeNull();
    await startRecording();
    history.back();
    await waitFor(() => expect(question(), `round ${round}: back asks`).toBeTruthy());
    await waitFor(() => expect(location.hash).toBe("#lab"));
    tap("Leave and lose it");
    await home();
  }
});

test("a double tap on Leave and lose it does not reach the home page, but a later tap does", async () => {
  await openLab();
  await startRecording();
  tap("Home, leave the Lab");
  const back = vi.spyOn(history, "back");
  tap("Leave and lose it");
  tap("Leave and lose it");
  expect(back).toHaveBeenCalledTimes(1);
  const link = await home();
  expect(fireEvent.click(link, { detail: 1 })).toBe(false);
  expect(location.hash).toBe("");
  // A link that the browser follows by itself is stopped too.
  expect(fireEvent.click(screen.getByRole("link", { name: "Mollerz memberships" }), { detail: 1 })).toBe(false);
  await new Promise((done) => setTimeout(done, DOUBLE_TAP_MS));
  fireEvent.click(link, { detail: 1 });
  await lab();
});

test("the back gesture closes the address prompt first, and what was typed is still there", async () => {
  const value = new FakeBluetooth(async () => new FakeGanCube(4, await loadCube(), { canListen: false }).device);
  Object.assign(value, { getAvailability: async () => true });
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value });
  try {
    await openLab();
    tap("Connect cube");
    const field = () => screen.findByRole<HTMLInputElement>("textbox", { name: "MAC address" });
    fireEvent.change(await field(), { target: { value: "AA:BB:CC" } });
    history.back();
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "MAC address" })).toBeNull());
    await waitFor(() => expect(location.hash).toBe("#lab"));
    await waitFor(() => button("Connect cube"));
    tap("Connect cube");
    expect((await field()).value).toBe("AA:BB:CC");
    history.back();
    await waitFor(() => button("Connect cube"));
    await waitFor(() => expect(location.hash).toBe("#lab"));
    history.back();
    await home();
  } finally {
    Reflect.deleteProperty(navigator, "bluetooth");
  }
});

describe("keeping the screen awake", () => {
  class FakeLock extends EventTarget {
    released = false;
    async release() {
      if (this.released) return;
      this.released = true;
      this.dispatchEvent(new Event("release"));
    }
  }
  let locks: FakeLock[];
  let request: ReturnType<typeof vi.fn>;
  const held = () => locks.filter((lock) => !lock.released).length;
  const hide = (hidden: boolean) => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
    if (hidden) for (const lock of locks) void lock.release();
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
  };

  beforeEach(() => {
    locks = [];
    request = vi.fn(async () => (locks.push(new FakeLock()), locks.at(-1)));
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
  });

  test("held while a cube is connected, taken again after being hidden, and let go afterwards", async () => {
    await openLab();
    expect(request).not.toHaveBeenCalled();
    tap("Use simulated cube");
    await waitFor(() => expect(held()).toBe(1));
    hide(true);
    expect(held()).toBe(0);
    await new Promise((done) => setTimeout(done, 100));
    expect(request).toHaveBeenCalledTimes(1);
    hide(false);
    await waitFor(() => expect(held()).toBe(1));
    expect(request).toHaveBeenCalledTimes(2);
    tap("Disconnect");
    await waitFor(() => expect(held()).toBe(0));
  });

  test("held while a recording runs without a cube, and let go on leaving", async () => {
    await openLab();
    await startRecording();
    tap("Disconnect");
    await waitFor(() => expect(document.body.textContent).toContain("The recording is still running"));
    expect(held()).toBe(1);
    tap("Home, leave the Lab");
    await new Promise((done) => setTimeout(done, DOUBLE_TAP_MS));
    tap("Leave and lose it");
    await home();
    await waitFor(() => expect(held()).toBe(0));
  });

  test("a lock that is given only after the cube has gone is let go", async () => {
    let give = () => {};
    request.mockImplementation(() => new Promise((resolve) => (give = () => resolve((locks.push(new FakeLock()), locks.at(-1))))));
    await openLab();
    tap("Use simulated cube");
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    tap("Disconnect");
    await waitFor(() => button("Use simulated cube"));
    give();
    await new Promise((done) => setTimeout(done, 50));
    expect([locks.length, held()]).toEqual([1, 0]);
  });

  test("a refusal, or losing it to the system, does not make the app ask again and again", async () => {
    request.mockRejectedValueOnce(new Error("synthetic"));
    await openLab();
    tap("Use simulated cube");
    await new Promise((done) => setTimeout(done, 200));
    expect(request).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("Connected and in sync");
    hide(true);
    hide(false);
    await waitFor(() => expect(held()).toBe(1));
    await locks.at(-1)!.release();
    await new Promise((done) => setTimeout(done, 200));
    expect(request).toHaveBeenCalledTimes(2);
  });
});
