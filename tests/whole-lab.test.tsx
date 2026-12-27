// @vitest-environment jsdom
// The real screens, controller, tracker, recorder and devices together, as someone would use
// them. The GAN cube and its address are made up, but the Bluetooth library is the real one.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openLab, type OpenLab } from "../src/app/browser";
import { MAC_KEY } from "../src/app/macStore";
import type { LabState } from "../src/app/types";
import { readCapture } from "../src/capture/file";
import type { CaptureFile } from "../src/capture/types";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import type { QuarterTurn } from "../src/cube/moves";
import { loadCube } from "../src/cube/state";
import { Lab } from "../src/ui/lab/Lab";
import { createFakeHold } from "../src/ui/lab/preview/fakeHold";
import { FakeBluetooth } from "./fake-browser";
import { FAKE_MAC, FAKE_NAME, FakeGanCube } from "./fake-gan-cube";
import { picture } from "./picture-kit";

const puzzle = await loadCube();
const WRONG_MAC = "11:22:33:44:55:66"; // synthetic

let open: OpenLab;
let seen: LabState[];
let saved: { name: string; blob: Blob }[];
let printed: unknown[][];

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  // Drawing hundreds of turns frame by frame is slow in jsdom. tests/cube-3d.test.tsx looks at that.
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  saved = [];
  printed = [];
  for (const method of ["log", "info", "warn", "error", "debug", "trace"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void printed.push(args));
  }
  let blob: Blob;
  URL.createObjectURL = (made) => ((blob = made as Blob), "blob:synthetic");
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, blob });
  });
});
afterEach(() => {
  cleanup();
  open.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "bluetooth");
});

function show() {
  open = openLab(puzzle);
  seen = [];
  open.lab.subscribe(() => seen.push(open.lab.getState()));
  render(<Lab lab={open.lab} holding={createFakeHold()} />);
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const tap = async (name: string | RegExp) => {
  fireEvent.click(button(name));
  await pass(0);
};
const tab = async (name: string) => {
  fireEvent.click(document.querySelector(`[data-for=${name.toLowerCase()}]`)!);
  await pass(0);
};
const type = (name: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
const status = () => screen.getByRole("status", { name: "Cube status" }).textContent;
const notice = () => screen.getByRole("alert", { name: "Tracking notice" }).textContent;
const problem = () => screen.getAllByRole("alert", { name: "Problem" }).map((alert) => alert.textContent).join();
const fact = (name: string) => screen.getAllByText(name)[0].nextSibling?.textContent;
const state = () => open.lab.getState();

async function savedFile(): Promise<{ text: string; capture: CaptureFile }> {
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(saved.at(-1)!.blob);
    void vi.advanceTimersByTimeAsync(100);
  });
  const result = readCapture(text);
  if (!result.ok) throw new Error(result.problems.join());
  return { text, capture: result.capture };
}

async function loadFile(text: string) {
  await tab("Replay");
  const file = Object.assign(new File([text], "synthetic.json"), { text: async () => text });
  fireEvent.change(screen.getByLabelText("Recording file"), { target: { files: [file] } });
  await pass(0);
}

/** Loads the file, plays it at 10 times the speed and compares the end with the recording's. */
async function replayAndCompare(text: string, capture: CaptureFile) {
  await loadFile(text);
  expect(status()).toContain("Replay ready");
  expect(picture()).toBe(capture.startState?.facelets);
  await tap("10×");
  await tap("Play");
  await pass(capture.endedAtHostMs - capture.startedAtHostMs + 100);
  expect(status()).toContain("Replay finished");
  expect(picture()).toBe(capture.endState?.facelets);
  expect(state().cube).toMatchObject({ sync: "synced", current: capture.endState });
}

test("simulated cube: connect, turn, record, save, load and replay to the same end", async () => {
  show();
  // jsdom has no Web Bluetooth.
  expect(status()).toContain("This browser cannot connect to a cube");
  await tap("Use simulated cube");
  await pass(200);
  expect(status()).toContain("Connected and in sync");
  expect(picture()).toBe(SOLVED_FACELETS);
  await tap("U, up face clockwise");
  await tab("Record");
  type("Label", "Synthetic: whole Lab");
  await tap("Start recording");
  await tab("Cube");
  for (const turn of [/^R, /, /^F', /, /^D, /]) {
    await tap(turn);
    await pass(300);
  }
  expect(screen.getByText(/● Recording/)).toBeTruthy();
  const end = picture();
  await tap("Stop recording");
  await tap("Save recording");
  await tap("Save file");
  expect(saved[0].name).toMatch(/^cube-.*-synthetic-whole-lab\.json$/);
  const { text, capture } = await savedFile();
  expect(capture).toMatchObject({ label: "Synthetic: whole Lab", device: { kind: "simulated" }, endState: { facelets: end } });
  expect(capture.events.filter(({ type }) => type === "move")).toHaveLength(3);
  expect(capture.events.filter(({ type }) => type === "gyro").length).toBeGreaterThan(40);
  await replayAndCompare(text, capture);
  expect(fact("Moves")).toBe("3");
  await tap("Leave");
  expect(status()).toContain("This browser cannot connect to a cube");
  // Only the centres.
  expect(picture()).toBe("URFDLB");
  expect(printed).toEqual([]);
});

describe("made-up GAN cube on the real library", () => {
  let cube: FakeGanCube;

  function useCube(generation: 2 | 3 | 4) {
    cube = new FakeGanCube(generation, puzzle, { canListen: false });
    const value = new FakeBluetooth(async () => cube.device);
    Object.defineProperty(navigator, "bluetooth", { configurable: true, value });
    show();
  }
  const turn = async (move: QuarterTurn, options?: { lose: boolean }) => {
    cube.turn(move, options);
    await pass(100);
  };
  const enterMac = async (mac: string) => {
    type("MAC address", mac);
    await tap("Connect");
  };
  async function connectFirst() {
    await tap("Connect cube");
    await pass(1000);
    await enterMac(FAKE_MAC.toLowerCase());
    await pass(1000);
  }

  test.each([2, 4] as const)("Gen%i: lose moves, recover, lose the connection, and replay it all", async (generation) => {
    useCube(generation);
    await connectFirst();
    expect(status()).toContain("Connected and in sync");
    await turn("R");
    expect(picture()).toBe(cube.facelets);

    await tap("Start recording");
    await turn("U");
    // More than the driver can recover, and then one that shows the gap.
    for (let i = 0; i < 12; i++) await turn(i % 2 ? "F" : "L'", { lose: true });
    await turn("D");
    await pass(5000);
    if (generation === 2) {
      // The app sees the gap and asks for the state by itself.
      expect(status()).toContain("In sync again");
      expect(notice()).toContain("may be missing");
      expect(state().recording.discontinuities).toBe(1);
    } else {
      // This driver keeps quiet about the gap and holds back every later turn. A regular check shows it.
      expect(picture()).toBe(cube.facelets);
      await pass(3000);
      expect(status()).toContain("In sync, but 13 turns are missing");
      expect(state().recording.discontinuities).toBe(0);
    }
    expect(picture()).toBe(cube.facelets);

    act(() => cube.gatt.disconnect());
    await pass(100);
    expect(status()).toContain("Connection lost");
    expect(status()).toContain("The recording is still running");
    cube.turn("B");
    await tap("Connect cube");
    await pass(1500);
    expect(screen.queryByRole("dialog")).toBeNull(); // It remembers the address.
    expect(status()).toContain("In sync again");
    expect(notice()).toContain("may be missing");
    expect(picture()).toBe(cube.facelets);
    expect(state().recording.discontinuities).toBe(generation === 2 ? 2 : 1);
    await turn("U'");
    const end = cube.facelets;
    await tap("Stop recording");
    await tap("Save recording");
    await tap("Save file");
    expect(state().recording.exported).toBe(true);
    const { text, capture } = await savedFile();
    expect(capture.endState?.facelets).toBe(end);
    expect(capture.events.map((event) => event.type === "connection" && (event.reason ?? event.status)).filter(Boolean)).toEqual([
      "lost", "connecting", "connected",
    ]);
    await replayAndCompare(text, capture);
  });

  // The first turn after a check, so that nothing but the next check can show the loss.
  test.each([2, 3, 4] as const)("Gen%i: the last turn is lost, and the picture is right a second later", async (generation) => {
    useCube(generation);
    cube.sendsHistory = true;
    await connectFirst();
    await tap("Start recording");
    await turn("R");
    cube.turn("U", { lose: true });
    await pass(500);
    expect(picture()).not.toBe(cube.facelets);
    await pass(600);
    expect(picture()).toBe(cube.facelets);
    await pass(3000);
    // Gen2 sends it again only with the next turn. The others are asked for it by the driver.
    expect(status()).toContain(generation === 2 ? "In sync, but a turn is missing" : "Connected and in sync");
    await turn("F");
    expect(status()).toContain("Connected and in sync");
    expect(notice()).toBe("");
    expect(state().cube).toMatchObject({ moveCount: 3, missedMoves: 0, discontinuities: 0 });
    cube.turn("L", { lose: true });
    await tap("Stop recording");
    await tab("Record");
    await pass(100);
    expect(fact("Cube at end")).toBe("✓ Sent by the cube");
    await tap("Save file");
    const { text, capture } = await savedFile();
    expect(capture.endState?.facelets).toBe(cube.facelets);
    await replayAndCompare(text, capture);
  });

  test.each([2, 3, 4] as const)("Gen%i: 200 fast turns with checks all arrive, once each", async (generation) => {
    useCube(generation);
    await connectFirst();
    await tap("Start recording");
    const { asked } = cube;
    const faces = ["U", "R'", "F", "D'", "L", "B"] as const;
    for (let i = 0; i < 200; i++) {
      cube.turn(faces[(i * 7 + (i >> 2)) % 6]);
      await pass(125);
    }
    await pass(1500);
    expect(cube.asked - asked).toBeGreaterThanOrEqual(5);
    expect(state().cube).toMatchObject({ moveCount: 200, missedMoves: 0, discontinuities: 0, sync: "synced" });
    expect(state().log.events.flatMap((event) => (event.type === "move" ? [event.move] : []))).toEqual(cube.done);
    expect(picture()).toBe(cube.facelets);
  });

  // The count that the cube sends starts again after 255.
  test.each([3, 4] as const)("Gen%i: turns lost after the 256th are still sent again", async (generation) => {
    useCube(generation);
    cube.sendsHistory = true;
    await connectFirst();
    for (let i = 0; i < 300; i++) await turn(i % 2 ? "R" : "U", { lose: i > 250 && i % 5 === 0 });
    await pass(3000);
    expect(state().cube).toMatchObject({ moveCount: 300, missedMoves: 0, discontinuities: 0, sync: "synced" });
    expect(picture()).toBe(cube.facelets);
  });

  test("a wrong address: says so, asks again with it filled in, and then remembers the right one", async () => {
    useCube(4);
    await tap("Connect cube");
    await pass(1000);
    await enterMac("not an address");
    expect(problem()).toContain("not a MAC address");
    await enterMac(WRONG_MAC);
    await pass(12_000);
    expect(status()).toContain("Could not connect");
    expect(problem()).toContain("wrong-address");
    expect(localStorage.length).toBe(0);
    await tap("Connect cube");
    await pass(1000);
    expect(screen.getByRole("dialog").textContent).toContain("The last address may be wrong");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "MAC address" }).value).toBe(WRONG_MAC);
    await enterMac(FAKE_MAC);
    await pass(1000);
    expect(status()).toContain("Connected and in sync");
    expect(problem()).toBe("");
    expect(localStorage.getItem(MAC_KEY)).toBe(FAKE_MAC);
  });

  test("a wrong saved address leads to the prompt, filled in; forgetting it leaves the prompt empty", async () => {
    localStorage.setItem(MAC_KEY, WRONG_MAC);
    useCube(4);
    await tap("Connect cube");
    await pass(12_000);
    expect(status()).toContain("Could not connect");
    await tap("Connect cube");
    await pass(1000);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "MAC address" }).value).toBe(WRONG_MAC);
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" }).at(-1)!);
    await pass(0);
    expect(status()).toContain("Connecting cancelled");
    await tap("Forget the address");
    expect(localStorage.length).toBe(0);
    await tap("Connect cube");
    await pass(1000);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "MAC address" }).value).toBe("");
  });

  test("a cube that stops answering is shown as that, and recovers", async () => {
    useCube(4);
    await connectFirst();
    cube.mute = true;
    await tap("Check cube");
    await pass(3100);
    expect(status()).toContain("The cube is not answering");
    cube.mute = false;
    await tap("Check cube");
    await pass(100);
    expect(status()).toContain("Connected and in sync");
  });

  // 250 brings the count nearly all the way round, so it looks like a few moves back.
  test.each([20, 250])("while the page sleeps the cube is turned %i times: not in sync until it has been asked", async (count) => {
    useCube(4);
    await connectFirst();
    await tap("Start recording");
    await turn("F");
    const hide = (hidden: boolean) => {
      vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
    };
    hide(true);
    // The browser drops these.
    for (let i = 0; i < count; i++) cube.turn(i % 2 ? "R" : "U", { lose: true });
    await pass(10_000);
    hide(false);
    expect(status()).toContain("Out of sync: moves may be missing");
    expect(document.querySelector("figcaption")!.textContent).toContain("It may be wrong");
    await pass(100);
    expect(picture()).toBe(cube.facelets);
    expect(notice()).toContain("moves may be missing during this recording");
    await tap("Stop recording");
    await tap("Save recording");
    await tap("Save file");
    const { text, capture } = await savedFile();
    expect(capture.endState?.facelets).toBe(cube.facelets);
    // A replay cannot know of the sleep. See Replaying in capture/types.ts for the other case.
    if (count === 20) await replayAndCompare(text, capture);
  });

  test("the address is only in its one storage key, and the name only where it is shown", async () => {
    useCube(4);
    // A wrong address first, so that failures are searched too.
    await tap("Connect cube");
    await pass(1000);
    await enterMac(WRONG_MAC);
    await pass(12_000);
    await connectFirst();
    await tap("Start recording");
    await turn("R");
    act(() => cube.gatt.disconnect());
    await pass(100);
    await tap("Connect cube");
    await pass(1500);
    await tap("Stop recording");
    await tap("Save recording");
    await tap("Save file");
    const { text, capture } = await savedFile();
    await replayAndCompare(text, capture);

    /** However it is written: with other separators, in lower case, or its telling last part. */
    const secret = (mac: string) => new RegExp(mac.split(":").join("[^0-9a-z]?") + "|" + mac.split(":").slice(3).join("[^0-9a-z]?"), "i");
    const secrets = [secret(FAKE_MAC), secret(WRONG_MAC), new RegExp(FAKE_NAME, "i"), /synthetic-EEFF/i];
    const find = (where: unknown) => secrets.filter((each) => each.test(typeof where === "string" ? where : JSON.stringify(where)));

    expect(find({ a: FAKE_MAC.toLowerCase().replaceAll(":", "-"), b: WRONG_MAC, c: FAKE_NAME })).toHaveLength(4);
    expect(seen.length).toBeGreaterThan(50);
    expect(seen.some(({ connection }) => connection.deviceName === FAKE_NAME)).toBe(true);
    expect(seen.some(({ macPrompt }) => macPrompt?.deviceName === FAKE_NAME)).toBe(true);
    expect(seen.some(({ message }) => message?.text.includes("wrong-address"))).toBe(true);
    for (const { connection, macPrompt, ...rest } of seen) {
      // The contract has the name in these two places, for the screen.
      const others = { ...rest, connection: { ...connection, deviceName: null }, macPrompt: { ...macPrompt, deviceName: null } };
      expect(find(others)).toEqual([]);
    }
    expect(find(text)).toEqual([]);
    expect(find(saved.map(({ name }) => name))).toEqual([]);
    expect(printed).toEqual([]);
    expect(find(document.body.innerHTML)).toEqual([]);
    expect(Object.entries({ ...localStorage })).toEqual([[MAC_KEY, FAKE_MAC]]);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });
});
