import { expect, expectTypeOf, test } from "vitest";
import {
  CAPTURE_FORMAT,
  CAPTURE_VERSION,
  type CaptureCubeState,
  type CaptureFile,
  type Playback,
  type ReplayDevice,
  type ReplaySpeed,
} from "../src/capture/types";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMove, applyMoves, loadCube, solvedState, toFacelets, type CubeState } from "../src/cube/state";
import { startTracking, track, type TrackingStart } from "../src/device/tracker";
import type { LabController, LabState } from "../src/app/types";
import type {
  CommandResult,
  ConnectionStatus,
  CubeCommand,
  CubeDevice,
  DeviceEvent,
  DeviceInfo,
  SimulatedCubeDevice,
} from "../src/device/types";

type WithoutBase<E> = E extends DeviceEvent ? Omit<E, "seq" | "hostReceivedMs" | "deviceMs"> : never;

const cube = await loadCube();

/** The smallest honest simulated cube. */
class FakeDevice implements SimulatedCubeDevice {
  readonly kind = "simulated";
  readonly name = null;
  status: ConnectionStatus = "disconnected";
  info: DeviceInfo | null = null;
  #cube: CubeState = solvedState(cube);
  #serial = 0;
  #toLose = 0;
  #seq = 0;
  #listeners = new Set<(event: DeviceEvent) => void>();

  async connect() {
    this.status = "connecting";
    this.#emit({ type: "connection", status: "connecting", info: null, reason: null });
    this.info = {
      kind: this.kind,
      protocol: null,
      hardwareVersion: null,
      softwareVersion: null,
      capabilities: {
        gyro: false,
        battery: false,
        commands: { requestFacelets: true, requestBattery: false, requestInfo: false },
      },
    };
    this.status = "connected";
    this.#emit({ type: "connection", status: "connected", info: this.info, reason: null });
  }

  async disconnect() {
    this.#end("requested");
  }

  loseConnection() {
    this.#end("lost");
  }

  loseNextMoves(count: number) {
    this.#toLose = count;
  }

  turn(move: QuarterTurn) {
    this.#cube = applyMove(this.#cube, move);
    this.#serial = (this.#serial + 1) & 255;
    if (this.#toLose > 0) this.#toLose--;
    else if (this.info) this.#emit({ type: "move", move, hostMoveMs: 1000, deviceSerial: this.#serial });
  }

  async send(command: CubeCommand): Promise<CommandResult> {
    if (!this.info) return { status: "not-connected" };
    if (!this.info.capabilities.commands[command]) return { status: "unsupported" };
    const facelets = toFacelets(this.#cube);
    this.#emit({ type: "facelets", facelets, source: "device", deviceSerial: this.#serial });
    return { status: "sent" };
  }

  subscribe(listener: (event: DeviceEvent) => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  #end(reason: "requested" | "lost") {
    if (this.status === "disconnected") return;
    this.status = "disconnected";
    this.info = null;
    this.#emit({ type: "connection", status: "disconnected", info: null, reason });
  }

  #emit(details: WithoutBase<DeviceEvent>) {
    const event = { ...details, seq: this.#seq++, hostReceivedMs: 1000, deviceMs: null } as DeviceEvent;
    for (const listener of this.#listeners) listener(event);
  }
}

test("a small fake device can implement CubeDevice", async () => {
  const device: CubeDevice = new FakeDevice();
  const events: DeviceEvent[] = [];
  const unsubscribe = device.subscribe((event) => events.push(event));

  expect(await device.send("requestFacelets")).toEqual({ status: "not-connected" });
  await device.connect();
  expect(await device.send("requestFacelets")).toEqual({ status: "sent" });
  expect(await device.send("requestBattery")).toEqual({ status: "unsupported" });
  await device.disconnect();
  await device.disconnect();
  unsubscribe();
  await device.connect();

  expect(events.map((event) => [event.seq, event.type])).toEqual([
    [0, "connection"],
    [1, "connection"],
    [2, "facelets"],
    [3, "connection"],
  ]);
});

/** Delivers everything at once, with no pausing part-way: enough to check the contract. */
class FakeReplay implements ReplayDevice {
  readonly kind = "replay";
  readonly name = null;
  status: ConnectionStatus = "disconnected";
  info: DeviceInfo | null = null;
  playback: Playback;
  #capture: CaptureFile;
  #listeners = new Set<(event: DeviceEvent) => void>();
  #watchers = new Set<() => void>();

  constructor(capture: CaptureFile) {
    this.#capture = capture;
    const durationMs = capture.endedAtHostMs - capture.startedAtHostMs;
    const eventCount = capture.events.length;
    this.playback = { status: "paused", speed: 1, position: 0, eventCount, positionMs: 0, durationMs };
  }

  async connect() {
    this.status = "connected";
    this.info = this.#capture.device;
  }

  async disconnect() {
    this.pause();
    this.status = "disconnected";
    this.info = null;
  }

  async send(): Promise<CommandResult> {
    return { status: "unsupported" };
  }

  play() {
    if (this.status !== "connected" || this.playback.status !== "paused") return;
    this.#change({ status: "playing" });
    for (const event of this.#capture.events) {
      this.#change({ position: this.playback.position + 1 });
      for (const listener of this.#listeners) listener(event);
    }
    this.#change({ status: "finished", positionMs: this.playback.durationMs });
  }

  pause() {
    if (this.playback.status === "playing") this.#change({ status: "paused" });
  }

  setSpeed(speed: ReplaySpeed) {
    this.#change({ speed });
  }

  subscribe(listener: (event: DeviceEvent) => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  subscribePlayback(listener: () => void) {
    this.#watchers.add(listener);
    return () => void this.#watchers.delete(listener);
  }

  #change(changes: Partial<Playback>) {
    this.playback = { ...this.playback, ...changes };
    for (const watcher of this.#watchers) watcher();
  }
}

function captureOf(parts: Partial<CaptureFile>): CaptureFile {
  return {
    format: CAPTURE_FORMAT,
    version: CAPTURE_VERSION,
    app: { version: "0.0.1", commit: null },
    clocks: { host: { unit: "ms", source: "performance.now" }, device: { unit: "ms", source: "cube" } },
    startedAt: "2026-01-31T09:30:00.000Z",
    startedAtHostMs: 900,
    endedAtHostMs: 1200,
    device: null,
    label: "synthetic",
    expectedAlgorithm: null,
    notes: null,
    startState: null,
    endState: null,
    events: [],
    ...parts,
  };
}

/** What a controller does: one tracking per device object, started from the capture. */
async function replay(capture: CaptureFile) {
  const device: ReplayDevice = new FakeReplay(capture);
  let tracking = startTracking(cube, capture);
  const seen: DeviceEvent[] = [];
  device.subscribe((event) => {
    seen.push(event);
    tracking = track(tracking, event);
  });
  await device.connect();
  device.play();
  expect(device.playback.status).toBe("finished");
  expect(seen).toEqual(capture.events);
  return tracking;
}

test("a recording that starts just after a snapshot replays to its recorded end state", async () => {
  // The review's failing case. R is move 11 and U is move 12, which was lost. A snapshot
  // at 12 includes both. Recording starts, and then U is recovered.
  const truth = toFacelets(applyMoves(solvedState(cube), ["R", "U"]));
  const state: CaptureCubeState = { facelets: truth, source: "device", deviceSerial: 12 };
  const capture = captureOf({
    startState: state,
    endState: state,
    events: [
      { type: "move", seq: 40, hostReceivedMs: 1200, deviceMs: null, move: "U", hostMoveMs: null, deviceSerial: 12 },
    ],
  });
  const end = await replay(JSON.parse(JSON.stringify(capture)));
  expect(end.status).toBe("synced");
  expect({ facelets: toFacelets(end.state!), source: end.source, deviceSerial: end.serial }).toEqual(capture.endState);
});

test("a simulated cube, the tracker and a replay agree, across lost moves and a lost connection", async () => {
  const device = new FakeDevice();
  let tracking = startTracking(cube);
  const events: DeviceEvent[] = [];
  device.subscribe((event) => {
    events.push(event);
    tracking = track(tracking, event);
  });
  await device.connect();
  await device.send("requestFacelets");
  device.turn("R");

  const start = tracking;
  const from = events.length;
  const startState: CaptureCubeState = { facelets: toFacelets(start.state!), source: start.source!, deviceSerial: start.serial };
  const info = device.info;
  device.turn("U");
  device.loseNextMoves(2);
  device.turn("F");
  device.turn("L");
  device.turn("D");
  expect(tracking).toMatchObject({ status: "lost", reason: "missing-moves", missedMoves: 2 });
  await device.send("requestFacelets");
  expect(tracking).toMatchObject({ status: "synced", discontinuities: 1, serial: 5 });
  device.loseConnection();
  device.turn("B");
  await device.connect();
  expect(tracking.status).toBe("lost");
  await device.send("requestFacelets");
  device.turn("R'");
  expect(tracking).toMatchObject({ status: "synced", discontinuities: 2, serial: 7 });
  expect(toFacelets(tracking.state!)).toBe(toFacelets(applyMoves(solvedState(cube), ["R", "U", "F", "L", "D", "B", "R'"])));

  const end = await replay(captureOf({ device: info, startState, events: events.slice(from) }));
  const { memory: _live, ...live } = tracking;
  const { memory: _again, ...again } = end;
  expect(toFacelets(again.state!)).toBe(toFacelets(live.state!));
  expect({ ...again, state: null }).toEqual({ ...live, state: null });
});

test("a capture survives JSON unchanged", () => {
  const capture = captureOf({
    expectedAlgorithm: "R",
    startState: { facelets: SOLVED_FACELETS, source: "device", deviceSerial: 254 },
    events: [
      { type: "move", seq: 4, hostReceivedMs: 1000, deviceMs: 52, move: "R", hostMoveMs: 1000, deviceSerial: 255 },
      { type: "move", seq: 5, hostReceivedMs: 1100, deviceMs: null, move: "U'", hostMoveMs: null, deviceSerial: 0 },
    ],
  });
  expect(JSON.parse(JSON.stringify(capture))).toEqual(capture);
});

// The checks below are done by `tsc`, which `npm run build` runs.

/** Every property name reachable inside T. */
type DeepKeys<T> = T extends readonly (infer Item)[]
  ? DeepKeys<Item>
  : T extends object
    ? { [K in keyof T & string]: K | DeepKeys<T[K]> }[keyof T & string]
    : never;

type OptionalKeys<T> = T extends unknown
  ? { [K in keyof T]-?: undefined extends T[K] ? K : never }[keyof T]
  : never;

test("events and captures have no field for an address or name, and nothing optional", () => {
  type Private = "mac" | "MAC" | "deviceMAC" | "macAddress" | "address" | "name" | "deviceName" | "hardwareName";
  expectTypeOf<Extract<DeepKeys<CaptureFile>, Private>>().toEqualTypeOf<never>();
  expectTypeOf<Extract<DeepKeys<CaptureFile>, "quaternion">>().toEqualTypeOf<"quaternion">();
  expectTypeOf<OptionalKeys<DeviceEvent>>().toEqualTypeOf<never>();
  expectTypeOf<OptionalKeys<CaptureFile>>().toEqualTypeOf<never>();
});

test("the contracts fit together", () => {
  expectTypeOf<CaptureFile>().toExtend<TrackingStart>();
  // Sync is worked out by the tracker, so it must not come back as an event.
  expectTypeOf<Extract<DeviceEvent, { type: "sync" }>>().toEqualTypeOf<never>();
});

test("the lab can be driven by React's external store hook", () => {
  type Hook = typeof import("react").useSyncExternalStore<LabState>;
  expectTypeOf<LabController["subscribe"]>().toExtend<Parameters<Hook>[0]>();
  expectTypeOf<LabController["getState"]>().toExtend<Parameters<Hook>[1]>();
});
