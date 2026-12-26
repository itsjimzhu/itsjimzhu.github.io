// Runs the adapter on the real, pinned library, with a made-up browser and cube.
// It shows how the library behaves, not how a real cube does. Everything is synthetic.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { loadCube, toFacelets } from "../src/cube/state";
import { BluetoothCube } from "../src/device/bluetooth";
import { startTracking, track } from "../src/device/tracker";
import type { ConnectOptions, DeviceEvent } from "../src/device/types";
import { FakeBluetooth, FakeStorage, usableThroughProxy } from "./fake-browser";
import { FAKE_MAC, FakeGanCube } from "./fake-gan-cube";

const puzzle = await loadCube();
/** Where the library keeps addresses. */
const MAC_KEY = "smartcube-ble-mac:synthetic-id";
const WRONG_MAC = "11:22:33:44:55:66"; // synthetic

let stored: FakeStorage;
let cube: FakeGanCube;
let choosers: { choose: () => void }[];

function useCube(generation: 2 | 4, options?: { canListen: boolean }) {
  cube = new FakeGanCube(generation, puzzle, options);
  choosers = [];
  const requestDevice = () => new Promise((resolve) => choosers.push({ choose: () => resolve(cube.device) }));
  vi.stubGlobal("navigator", { bluetooth: new FakeBluetooth(requestDevice) });
}

beforeEach(() => {
  vi.useFakeTimers();
  stored = new FakeStorage();
  vi.stubGlobal("localStorage", stored);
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

test("the made-up browser objects are as strict as real ones", async () => {
  const gatt = cube.gatt;
  const connecting = gatt.connect();
  await pass(500);
  await connecting;
  const [service] = await gatt.getPrimaryServices();
  const characteristic = await service.getCharacteristic("synthetic");
  const all = { bluetooth: navigator.bluetooth, device: cube.device, gatt, service, characteristic, properties: characteristic.properties };
  for (const [name, object] of Object.entries(all)) expect(await usableThroughProxy(object), name).toEqual([]);
});

test("the library asks the browser for a device before its first await", () => {
  const { start } = setUp();
  start();
  expect(choosers).toHaveLength(1);
  expect(Object.hasOwn(navigator.bluetooth, "requestDevice")).toBe(false);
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
  await pass(9000);
  await device.send("requestFacelets");
  await pass(100);
  expect(requestMac.mock.calls).toEqual(Array(2).fill([{ deviceName: cube.device.name, isRetry: false }]));
  expect(tracking).toMatchObject({ status: "synced", serial: 7 });
  expect(toFacelets(tracking.state!)).toBe(cube.facelets);
  await device.disconnect();
  expect(cube.gatt.connected).toBe(false);
  expect(story().at(-1)).toBe("requested");
});

test("Chrome's normal settings: a remembered address is given at once, and a wrong one is a retry next time", async () => {
  useCube(4, { canListen: false });
  const { device, story, start } = setUp();
  // Left by the library in earlier sessions. One is for this cube, and wrong.
  stored.setItem(MAC_KEY, WRONG_MAC);
  stored.setItem("smartcube-ble-mac:synthetic-old-id", FAKE_MAC);
  stored.setItem("synthetic-other-setting", "kept");
  const answers = [FAKE_MAC, WRONG_MAC, FAKE_MAC, FAKE_MAC];
  const requestMac = vi.fn(async (_: { isRetry: boolean }) => answers.shift()!);
  for (const [attempt, isRetry] of [false, false, true, false].entries()) {
    const outcome = start({ requestMac });
    choosers[attempt].choose();
    await pass(1000);
    expect(requestMac).toHaveBeenCalledTimes(attempt + 1);
    expect(requestMac.mock.lastCall![0].isRetry).toBe(isRetry);
    if (attempt === 1) {
      await pass(10_000);
      expect(outcome.error?.message).toContain("wrong-address");
      expect(story().slice(-3)).toEqual(["connecting", "error", "failed"]);
    } else {
      expect(device.status).toBe("connected");
      await device.disconnect();
    }
    expect([stored.length, stored.getItem("synthetic-other-setting")]).toEqual([1, "kept"]);
  }
});

test("losing the cube while its data is checked says so at once, and is not a retry", async () => {
  useCube(4, { canListen: false });
  cube.mute = true;
  const { story, device, start } = setUp();
  const requestMac = vi.fn(async (_: { isRetry: boolean }) => FAKE_MAC);
  const outcome = start({ requestMac });
  choosers[0].choose();
  await pass(2000);
  expect(outcome.error).toBeNull();
  cube.gatt.disconnect();
  await pass(0);
  expect(outcome.error?.message).toContain("lost-while-checking");
  expect(outcome.error?.message).not.toContain("address");
  await pass(30_000);
  expect(story()).toEqual(["connecting", "error", "failed"]);
  cube.mute = false;
  start({ requestMac });
  choosers[1].choose();
  await pass(1000);
  expect(requestMac.mock.lastCall![0].isRetry).toBe(false);
  expect(device.status).toBe("connected");
});

test("a wrong address fails after the library gives up, and the next attempt is a retry", async () => {
  const { device, story, start } = setUp();
  const requestMac = vi.fn(async () => WRONG_MAC);
  const outcome = start({ requestMac });
  choosers[0].choose();
  await pass(30_000);
  expect(outcome.error?.message).toContain("address may be wrong");
  expect(story()).toEqual(["connecting", "error", "failed"]);
  expect(cube.gatt.connected).toBe(false);
  expect(stored.length).toBe(0);
  start({ requestMac });
  choosers[1].choose();
  await pass(9000);
  expect(requestMac).toHaveBeenLastCalledWith({ deviceName: cube.device.name, isRetry: true });
  await device.disconnect();
});

describe("cancelling, then connecting the same cube again at once", () => {
  // When each stage is reached, with the address given at once or not. Times are the fake's.
  const stages = [
    { stage: "chooser", ms: 0, known: true },
    { stage: "listening for the cube", ms: 1000, known: true },
    { stage: "opening the connection", ms: 2600, known: true },
    { stage: "checking the data", ms: 10_000, known: true, mute: true },
    { stage: "listening for the address", ms: 5000, known: false },
    { stage: "asking the user", ms: 8500, known: false },
  ];

  test.each(stages)("$stage", async ({ stage, ms, known, mute = false }) => {
    cube.mute = mute;
    cube.connectMs = 1000;
    const { device, events, story, start } = setUp();
    const requestMac = vi.fn(() => (known ? Promise.resolve(FAKE_MAC) : new Promise<string | null>(() => {})));
    const outcome = start({ requestMac });
    if (stage !== "chooser") choosers[0].choose();
    await pass(ms);
    expect(requestMac).toHaveBeenCalledTimes(ms > 8000 ? 1 : 0);

    await device.disconnect();
    await pass(0);
    expect(story()).toEqual(["connecting", "cancelled"]);
    expect(outcome.error?.name).toBe("AbortError");
    expect(cube.gatt.connected).toBe(false);
    expect(cube.watching).toBe(0);

    cube.mute = false;
    start({ requestMac: async () => FAKE_MAC });
    choosers[0].choose(); // the old chooser may still be open, and answered
    choosers[1].choose();
    await pass(10_000);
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
