import { expect, expectTypeOf, test } from "vitest";
import {
  CAPTURE_FORMAT,
  CAPTURE_VERSION,
  type CaptureFile,
} from "../src/capture/types";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import type { LabController, LabState } from "../src/app/types";
import type {
  CommandResult,
  ConnectionStatus,
  CubeCommand,
  CubeDevice,
  DeviceEvent,
  DeviceInfo,
} from "../src/device/types";

type WithoutBase<E> = E extends DeviceEvent ? Omit<E, "seq" | "hostReceivedMs" | "deviceMs"> : never;

/** The smallest honest implementation: a solved cube that never turns. */
class FakeDevice implements CubeDevice {
  readonly kind = "simulated";
  readonly name = null;
  status: ConnectionStatus = "disconnected";
  info: DeviceInfo | null = null;
  #seq = 0;
  #listeners = new Set<(event: DeviceEvent) => void>();

  async connect() {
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
    if (this.status === "disconnected") return;
    this.status = "disconnected";
    this.info = null;
    this.#emit({ type: "connection", status: "disconnected", info: null, reason: "requested" });
  }

  async send(command: CubeCommand): Promise<CommandResult> {
    if (!this.info) return { status: "not-connected" };
    if (!this.info.capabilities.commands[command]) return { status: "unsupported" };
    this.#emit({ type: "facelets", facelets: SOLVED_FACELETS, source: "device", deviceSerial: null });
    return { status: "sent" };
  }

  subscribe(listener: (event: DeviceEvent) => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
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
    [1, "facelets"],
    [2, "connection"],
  ]);
});

test("a capture survives JSON unchanged", () => {
  const capture: CaptureFile = {
    format: CAPTURE_FORMAT,
    version: CAPTURE_VERSION,
    app: { version: "0.0.1", commit: null },
    clocks: {
      host: { unit: "ms", source: "performance.now" },
      device: { unit: "ms", source: "cube" },
    },
    startedAt: "2026-01-31T09:30:00.000Z",
    startedAtHostMs: 900,
    endedAtHostMs: 1200,
    device: null,
    label: "synthetic",
    expectedAlgorithm: "R",
    notes: null,
    startState: { facelets: SOLVED_FACELETS, source: "device" },
    endState: null,
    events: [
      { type: "move", seq: 4, hostReceivedMs: 1000, deviceMs: 52, move: "R", hostMoveMs: 1000, deviceSerial: 255 },
      { type: "move", seq: 5, hostReceivedMs: 1100, deviceMs: null, move: "U'", hostMoveMs: null, deviceSerial: 0 },
    ],
  };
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

test("the lab can be driven by React's external store hook", () => {
  type Hook = typeof import("react").useSyncExternalStore<LabState>;
  expectTypeOf<LabController["subscribe"]>().toExtend<Parameters<Hook>[0]>();
  expectTypeOf<LabController["getState"]>().toExtend<Parameters<Hook>[1]>();
});
