// Runs the adapter on the real, pinned library, with a made-up browser and cube.
// It shows how the library behaves, not how a real cube does. Everything is synthetic.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { loadCube, toFacelets } from "../src/cube/state";
import { BluetoothCube } from "../src/device/bluetooth";
import { startTracking, track } from "../src/device/tracker";
import type { ConnectOptions, DeviceEvent } from "../src/device/types";
import { FAKE_MAC, FakeGanCube } from "./fake-gan-cube";

const puzzle = await loadCube();
const MAC_KEY = "smartcube-ble-mac:synthetic-id";

let stored: Map<string, string>;
let cube: FakeGanCube;
let choosers: { choose: () => void }[];

function useCube(generation: 2 | 4) {
  cube = new FakeGanCube(generation, puzzle);
  choosers = [];
  const requestDevice = () => new Promise((resolve) => choosers.push({ choose: () => resolve(cube.device) }));
  vi.stubGlobal("navigator", { bluetooth: { requestDevice } });
}

beforeEach(() => {
  vi.useFakeTimers();
  stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  useCube(4);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function setUp() {
  const device = new BluetoothCube();
  const events: DeviceEvent[] = [];
  device.subscribe((event) => events.push(event));
  const story = () =>
    events.map((event) => (event.type === "connection" ? (event.reason ?? event.status) : event.type));
  const start = (options?: ConnectOptions) => {
    const outcome = { error: null as Error | null };
    device.connect(options).catch((error: Error) => (outcome.error = error));
    return outcome;
  };
  return { device, events, story, start };
}

test("the library asks the browser for a device before its first await", () => {
  const { start } = setUp();
  start();
  expect(choosers).toHaveLength(1);
  expect(Object.keys(navigator.bluetooth)).toEqual(["requestDevice"]);
});

test.each([2, 4] as const)("Gen%i: asks for the address once, connects, tracks and reconnects", async (generation) => {
  useCube(generation);
  const { device, story, start } = setUp();
  let tracking = startTracking(puzzle);
  device.subscribe((event) => (tracking = track(tracking, event)));
  const requestMac = vi.fn(async () => FAKE_MAC);
  const progress: string[] = [];
  start({ requestMac, onProgress: (text) => progress.push(text) });
  choosers[0].choose();
  await pass(7000);
  expect(requestMac).not.toHaveBeenCalled();
  await pass(2000);
  expect(requestMac).toHaveBeenCalledTimes(1);
  expect(device.status).toBe("connected");
  expect(device.info?.protocol).toBe(`gan-gen${generation}`);
  expect(progress).toEqual([
    "Choose your cube",
    "Listening for the cube",
    "Connecting to the cube",
    "Listening for the cube's address",
    "Checking the cube's data",
  ]);

  expect(await device.send("requestFacelets")).toEqual({ status: "sent" });
  await pass(100);
  for (const turn of ["R", "U'", "F", "B'", "L", "D"] as const) {
    cube.turn(turn);
    await pass(100);
  }
  expect(story()).toEqual(["connecting", "connected", "facelets", ...Array(6).fill("move")]);
  expect(tracking).toMatchObject({ status: "synced", missedMoves: 0, serial: 6 });
  expect(toFacelets(tracking.state!)).toBe(cube.facelets);
  await device.send("requestFacelets");
  await pass(100);
  expect(tracking).toMatchObject({ status: "synced", snapshotMatched: true, discontinuities: 0 });

  cube.gatt.disconnect();
  await pass(100);
  expect(story().at(-1)).toBe("lost");
  cube.turn("R");
  start({ requestMac });
  choosers[1].choose();
  await pass(5000);
  await device.send("requestFacelets");
  await pass(100);
  expect(requestMac).toHaveBeenCalledTimes(1); // the library remembered it
  expect(tracking).toMatchObject({ status: "synced", serial: 7 });
  expect(toFacelets(tracking.state!)).toBe(cube.facelets);
  await device.disconnect();
  expect(cube.gatt.connected).toBe(false);
  expect(story().at(-1)).toBe("requested");
});

test("a wrong address fails after the library gives up, and the next attempt is a retry", async () => {
  const { device, story, start } = setUp();
  const requestMac = vi.fn(async () => "11:22:33:44:55:66"); // synthetic
  const outcome = start({ requestMac });
  choosers[0].choose();
  await pass(30_000);
  expect(outcome.error?.message).toContain("address may be wrong");
  expect(story()).toEqual(["connecting", "error", "failed"]);
  expect(cube.gatt.connected).toBe(false);
  expect(stored.size).toBe(0);
  start({ requestMac });
  choosers[1].choose();
  await pass(9000);
  expect(requestMac).toHaveBeenLastCalledWith({ deviceName: cube.device.name, isRetry: true });
  await device.disconnect();
});

describe("cancelling, then connecting the same cube again at once", () => {
  // When each stage is reached, with the address known or not. Times are the fake's.
  const stages = [
    { stage: "chooser", ms: 0, known: true },
    { stage: "listening for the cube", ms: 1000, known: true },
    { stage: "opening the connection", ms: 2600, known: true },
    { stage: "checking the data", ms: 5000, known: true, mute: true },
    { stage: "listening for the address", ms: 5000, known: false },
    { stage: "asking the user", ms: 8500, known: false },
  ];

  test.each(stages)("$stage", async ({ stage, ms, known, mute = false }) => {
    if (known) stored.set(MAC_KEY, FAKE_MAC);
    cube.mute = mute;
    cube.connectMs = 1000;
    const { device, events, story, start } = setUp();
    const requestMac = vi.fn(() => new Promise<string | null>(() => {}));
    const outcome = start({ requestMac });
    if (stage !== "chooser") choosers[0].choose();
    await pass(ms);
    expect(requestMac).toHaveBeenCalledTimes(stage === "asking the user" ? 1 : 0);

    await device.disconnect();
    await pass(0);
    expect(story()).toEqual(["connecting", "cancelled"]);
    expect(outcome.error?.name).toBe("AbortError");
    expect(cube.gatt.connected).toBe(false);
    expect(cube.device.watching).toBe(0);

    cube.mute = false;
    stored.set(MAC_KEY, FAKE_MAC);
    start({ requestMac });
    choosers[0].choose(); // the old chooser may still be open, and answered
    choosers[1].choose();
    await pass(6000);
    expect(device.status).toBe("connected");
    const disconnections = cube.log.filter((entry) => entry === "disconnect").length;

    // Long enough for everything the old attempt could still do.
    await pass(120_000);
    cube.turn("R");
    await pass(100);
    expect(cube.log.filter((entry) => entry === "disconnect")).toHaveLength(disconnections);
    expect(story()).toEqual(["connecting", "cancelled", "connecting", "connected", "move"]);
    expect(events.at(-1)).toMatchObject({ move: "R", deviceSerial: 1 });
  });
});

test("an attempt cancelled while opening leaves nothing connected", async () => {
  stored.set(MAC_KEY, FAKE_MAC);
  cube.connectMs = 1000;
  const { device, start } = setUp();
  start();
  choosers[0].choose();
  await pass(2600);
  expect(cube.log).toEqual(["connect"]);
  await device.disconnect();
  await pass(60_000);
  expect(cube.gatt.connected).toBe(false);
  expect(cube.log).toEqual(["connect", "disconnect"]);
});
