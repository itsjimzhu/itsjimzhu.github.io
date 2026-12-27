import { afterEach, expect, test, vi } from "vitest";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import { applyMoves, loadCube, solvedState, toFacelets } from "../src/cube/state";
import { SimulatedCube, type SimulatedCubeOptions } from "../src/device/simulated";
import { startTracking, track } from "../src/device/tracker";
import type { DeviceEvent } from "../src/device/types";
import { FakeClock } from "./fake-clock";

const cube = await loadCube();

function setUp(options: Partial<SimulatedCubeOptions> = {}, start = 1000) {
  const clock = new FakeClock(start);
  const device = new SimulatedCube({ cube, clock, ...options });
  const events: DeviceEvent[] = [];
  device.subscribe((event) => events.push(event));
  return { clock, device, events };
}

/** A short form such as "move" or "connected". */
function names(events: DeviceEvent[]): string[] {
  return events.map((event) =>
    event.type === "connection" ? [event.status, event.reason].filter(Boolean).join(" ") : event.type,
  );
}

afterEach(() => void vi.unstubAllGlobals());

test("connecting reports each step and sends no snapshot by itself", async () => {
  const { device, events } = setUp();
  expect(device).toMatchObject({ kind: "simulated", status: "disconnected", info: null, name: null });
  await device.connect();
  expect(names(events)).toEqual(["connecting", "connected"]);
  expect(events.map((event) => event.seq)).toEqual([0, 1]);
  expect(device.status).toBe("connected");
  expect(device.info).toMatchObject({ kind: "simulated", capabilities: { gyro: false, battery: false } });
  expect(events[1]).toMatchObject({ info: device.info });
});

test("a turn is reported with its serial and the time that was passed in", async () => {
  const { clock, device, events } = setUp();
  await device.connect();
  clock.advance(250);
  device.turn("R");
  clock.advance(100);
  device.turn("U'");
  expect(events.slice(2)).toEqual([
    { type: "move", seq: 2, hostReceivedMs: 1250, deviceMs: 250, move: "R", hostMoveMs: 1250, deviceSerial: 1 },
    { type: "move", seq: 3, hostReceivedMs: 1350, deviceMs: 350, move: "U'", hostMoveMs: 1350, deviceSerial: 2 },
  ]);
});

test("it can imitate the fault of GAN cubes: a snapshot sent at turn 255 says 0", async () => {
  for (const faultyAt255 of [true, false]) {
    const { device, events } = setUp({ faultyAt255 });
    await device.connect();
    for (let i = 0; i < 257; i++) {
      device.turn("R");
      if (i >= 253) await device.send("requestFacelets");
    }
    const serials = (type: DeviceEvent["type"]) => events.filter((event) => event.type === type).map((event) => "deviceSerial" in event && event.deviceSerial);
    expect(serials("facelets")).toEqual([254, faultyAt255 ? 0 : 255, 0, 1]);
    expect(serials("move").slice(-4)).toEqual([254, 255, 0, 1]);
    const end = events.reduce(track, startTracking(cube));
    expect(end).toMatchObject({ status: "synced", serial: 1, snapshotMatched: true, discontinuities: 0 });
  }
});

test("a snapshot arrives when asked, from solved or from given facelets", async () => {
  const { device, events } = setUp();
  expect(await device.send("requestFacelets")).toEqual({ status: "not-connected" });
  await device.connect();
  expect(await device.send("requestFacelets")).toEqual({ status: "sent" });
  expect(events[2]).toMatchObject({ type: "facelets", facelets: SOLVED_FACELETS, source: "device", deviceSerial: 0 });

  const from = toFacelets(applyMoves(solvedState(cube), ["F", "R"]));
  const other = setUp({ facelets: from });
  await other.device.connect();
  other.device.turn("U");
  await other.device.send("requestFacelets");
  expect(other.events[3]).toMatchObject({
    facelets: toFacelets(applyMoves(solvedState(cube), ["F", "R", "U"])),
    deviceSerial: 1,
  });
});

test("bad options are refused with a reason", () => {
  expect(() => setUp({ facelets: "UUU" })).toThrow("Expected 54 stickers, got 3.");
  for (const batteryPercent of [101, -1, NaN]) expect(() => setUp({ batteryPercent })).toThrow("batteryPercent");
  expect(() => setUp({ gyro: { intervalMs: 0 } })).toThrow("intervalMs");
});

test("battery and info are answered if supported", async () => {
  const { device, events } = setUp({ batteryPercent: 80 });
  await device.connect();
  expect(device.info?.capabilities).toMatchObject({ battery: true, commands: { requestBattery: true } });
  expect(await device.send("requestBattery")).toEqual({ status: "sent" });
  expect(await device.send("requestInfo")).toEqual({ status: "sent" });
  expect(events.slice(2)).toMatchObject([
    { type: "battery", percent: 80 },
    { type: "info", info: device.info },
  ]);

  const without = setUp();
  await without.device.connect();
  expect(await without.device.send("requestBattery")).toEqual({ status: "unsupported" });
  expect(without.events).toHaveLength(2);
});

test("gyro samples come at the chosen rate, only while connected", async () => {
  const { clock, device, events } = setUp({ gyro: { intervalMs: 20 } });
  clock.advance(1000);
  expect(events).toEqual([]);
  await device.connect();
  clock.advance(100);
  const samples = events.filter((event) => event.type === "gyro");
  expect(samples.map((event) => event.hostReceivedMs)).toEqual([2020, 2040, 2060, 2080, 2100]);
  for (const { quaternion: q } of samples) expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1);
  await device.disconnect();
  expect(clock.waiting).toBe(0);
  clock.advance(1000);
  expect(events.at(-1)).toMatchObject({ type: "connection", reason: "requested" });
});

test("a stalled browser skips gyro samples rather than sending a burst", async () => {
  const sample = (elapsedMs: number) => ({ quaternion: { x: elapsedMs, y: 0, z: 0, w: 1 }, angularVelocity: null });
  const { clock, device, events } = setUp({ gyro: { intervalMs: 20, sample } }, 5000);
  await device.connect();
  clock.stall(1010);
  clock.advance(30);
  expect(events.slice(2).map((event) => event.hostReceivedMs)).toEqual([6010, 6020, 6040]);
  expect(events[2]).toMatchObject({ quaternion: { x: 1010 } });
});

test("serials wrap from 255 to 0, and turns are counted while disconnected", async () => {
  const { device, events } = setUp();
  for (let i = 0; i < 254; i++) device.turn("U");
  expect(events).toEqual([]);
  await device.connect();
  device.turn("R");
  device.turn("R");
  expect(events.slice(2)).toMatchObject([{ deviceSerial: 255 }, { deviceSerial: 0 }]);
  await device.send("requestFacelets");
  const moves = [...Array<"U">(254).fill("U"), "R", "R"] as const;
  expect(events[4]).toMatchObject({ facelets: toFacelets(applyMoves(solvedState(cube), moves)) });
});

test("lost moves turn the cube without a report, and the tracker notices", async () => {
  const { device, events } = setUp();
  await device.connect();
  await device.send("requestFacelets");
  device.loseNextMoves(2);
  device.turn("R");
  device.turn("U");
  expect(events).toHaveLength(3);
  device.turn("F");
  expect(events.reduce(track, startTracking(cube))).toMatchObject({ status: "lost", missedMoves: 2 });
  await device.send("requestFacelets");
  const end = events.reduce(track, startTracking(cube));
  expect(end.status).toBe("synced");
  expect(toFacelets(end.state!)).toBe(toFacelets(applyMoves(solvedState(cube), ["R", "U", "F"])));
});

test("a lost connection can be made again on the same object", async () => {
  const { clock, device, events } = setUp();
  device.loseConnection();
  await device.disconnect();
  expect(events).toEqual([]);
  await device.connect();
  device.loseConnection();
  expect(device).toMatchObject({ status: "disconnected", info: null });
  device.turn("R");
  clock.advance(500);
  await device.connect();
  device.turn("U");
  expect(names(events)).toEqual(["connecting", "connected", "disconnected lost", "connecting", "connected", "move"]);
  expect(events.map((event) => event.seq)).toEqual([0, 1, 2, 3, 4, 5]);
  // The cube's clock restarts when it connects, as on "gan-gen2".
  expect(events[5]).toMatchObject({ deviceSerial: 2, deviceMs: 0 });
});

test("connecting follows the contract when refused or cancelled", async () => {
  const aborted = setUp();
  await expect(aborted.device.connect({ signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
  expect(aborted.events).toEqual([]);

  const twice = setUp();
  await twice.device.connect();
  await expect(twice.device.connect()).rejects.toMatchObject({ name: "Error" });
  expect(twice.events).toHaveLength(2);

  for (const how of ["signal", "disconnect"]) {
    const { device, events } = setUp();
    const abort = new AbortController();
    const stop = device.subscribe(() => {
      stop();
      if (how === "signal") abort.abort();
      else void device.disconnect();
    });
    await expect(device.connect({ signal: abort.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(names(events)).toEqual(["connecting", "disconnected cancelled"]);
    expect(device.status).toBe("disconnected");
  }
});

test("every listener sees events in order, even if one acts on an event", async () => {
  const { device } = setUp();
  const late: DeviceEvent[] = [];
  device.subscribe((event) => {
    if (event.type === "connection" && event.status === "connected") device.turn("R");
    if (event.type === "move" && event.move === "R") void device.send("requestFacelets");
  });
  device.subscribe((event) => late.push(event));
  await device.connect();
  expect(names(late)).toEqual(["connecting", "connected", "move", "facelets"]);
  expect(late.map((event) => event.seq)).toEqual([0, 1, 2, 3]);
});

test("a listener that throws does not stop the others, and its error still surfaces", async () => {
  const { device } = setUp();
  const thrown: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (callback: () => void) => thrown.push(callback));
  const late: DeviceEvent[] = [];
  device.subscribe((event) => {
    if (event.type === "move") throw new Error("listener broke");
  });
  device.subscribe((event) => late.push(event));
  await device.connect();
  device.turn("R");
  device.turn("U");
  expect(names(late)).toEqual(["connecting", "connected", "move", "move"]);
  expect(thrown).toHaveLength(2);
  expect(thrown[0]).toThrow("listener broke");
});

test("asking to lose moves again replaces the earlier number", async () => {
  const { device, events } = setUp();
  await device.connect();
  device.loseNextMoves(5);
  device.loseNextMoves(1);
  device.turn("R");
  device.turn("U");
  expect(events.slice(2)).toMatchObject([{ type: "move", move: "U", deviceSerial: 2 }]);
});

test("the connection cannot be lost before it is made", async () => {
  const { device, events } = setUp();
  const stop = device.subscribe(() => {
    stop();
    device.loseConnection();
  });
  await device.connect();
  expect(names(events)).toEqual(["connecting", "connected"]);
});

test("disconnecting as soon as it connects leaves no gyro running", async () => {
  const { clock, device, events } = setUp({ gyro: { intervalMs: 20 } });
  device.subscribe((event) => {
    if (event.type === "connection" && event.status === "connected") void device.disconnect();
  });
  await device.connect();
  clock.advance(100);
  expect(names(events)).toEqual(["connecting", "connected", "disconnected requested"]);
  expect(clock.waiting).toBe(0);
});

test("several events caused by one listener keep their order", async () => {
  const { device } = setUp();
  const late: DeviceEvent[] = [];
  device.subscribe((event) => {
    if (event.type !== "connection" || event.status !== "connected") return;
    device.turn("R");
    device.turn("U");
    device.turn("F");
  });
  device.subscribe((event) => late.push(event));
  await device.connect();
  expect(late.map((event) => event.seq)).toEqual([0, 1, 2, 3, 4]);
});

test("subscribing and unsubscribing during an event take effect at once", async () => {
  const { device } = setUp();
  const removed: DeviceEvent[] = [];
  const added: DeviceEvent[] = [];
  let stop = () => {};
  const once = device.subscribe(() => {
    once();
    stop();
    device.subscribe((event) => added.push(event));
  });
  stop = device.subscribe((event) => removed.push(event));
  await device.connect();
  expect(removed).toEqual([]);
  // Not the event during which it subscribed.
  expect(names(added)).toEqual(["connected"]);
});

test("the same function can be subscribed twice, and each subscription ends by itself", async () => {
  const { device } = setUp();
  let calls = 0;
  const listener = () => void (calls += 1);
  const stop = device.subscribe(listener);
  device.subscribe(listener);
  await device.connect();
  expect(calls).toBe(4);
  stop();
  device.turn("R");
  expect(calls).toBe(5);
});
