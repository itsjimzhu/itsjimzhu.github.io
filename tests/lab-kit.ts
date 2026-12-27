/** Runs the real Lab controller with pretend time, storage, downloads and devices. All synthetic. */
import { SmartCubeLab, type LabOptions } from "../src/app/lab";
import { createMacStore } from "../src/app/macStore";
import type { LabState } from "../src/app/types";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMove, loadCube, solvedState, toFacelets } from "../src/cube/state";
import type {
  CommandResult,
  ConnectionEvent,
  ConnectionStatus,
  ConnectOptions,
  CubeCommand,
  CubeDevice,
  DeviceEvent,
  DeviceInfo,
} from "../src/device/types";
import { FakeStorage } from "./fake-browser";
import { FakeClock } from "./fake-clock";

export const cube = await loadCube();

export const INFO: DeviceInfo = {
  kind: "bluetooth",
  protocol: "gan-gen4",
  hardwareVersion: null,
  softwareVersion: null,
  capabilities: {
    gyro: true,
    battery: true,
    commands: { requestFacelets: true, requestBattery: true, requestInfo: true },
  },
};

type Body<E = DeviceEvent> = E extends DeviceEvent ? Omit<E, "seq" | "hostReceivedMs" | "deviceMs"> : never;

/** Does only what a test tells it to. */
export class ScriptedCube implements CubeDevice {
  readonly kind = "bluetooth";
  status: ConnectionStatus = "disconnected";
  info: DeviceInfo | null = null;
  name: string | null = null;
  readonly sent: CubeCommand[] = [];
  answer: CommandResult = { status: "sent" };
  options: ConnectOptions = {};
  connects = 0;
  #seq = 0;
  #listeners = new Set<(event: DeviceEvent) => void>();
  #resolve = () => {};
  #reject = (_: Error) => {};

  constructor(readonly clock: FakeClock) {}

  connect(options: ConnectOptions = {}): Promise<void> {
    this.connects += 1;
    this.options = options;
    this.#say("connecting", null);
    return new Promise((resolve, reject) => {
      this.#resolve = resolve;
      this.#reject = reject;
    });
  }
  succeed(info = INFO) {
    this.info = info;
    this.name = "GAN-SYNTHETIC";
    this.#say("connected", null);
    this.#resolve();
  }
  fail(message: string) {
    this.emit({ type: "error", code: "connection-failed", message });
    this.end("failed");
  }
  end(reason: ConnectionEvent["reason"]) {
    this.info = this.name = null;
    this.#say("disconnected", reason);
    this.#reject(new Error("synthetic"));
  }
  async disconnect() {
    if (this.status !== "disconnected") this.end(this.status === "connected" ? "requested" : "cancelled");
  }
  async send(command: CubeCommand) {
    this.sent.push(command);
    return this.answer;
  }
  subscribe(listener: (event: DeviceEvent) => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
  emit(body: Body) {
    const event = { deviceMs: null, ...body, seq: this.#seq++, hostReceivedMs: this.clock.now() } as DeviceEvent;
    for (const listener of [...this.#listeners]) listener(event);
    return event;
  }
  get asks() {
    return this.sent.filter((command) => command === "requestFacelets").length;
  }
  get listeners() {
    return this.#listeners.size;
  }
  #say(status: ConnectionStatus, reason: ConnectionEvent["reason"]) {
    this.status = status;
    this.emit({ type: "connection", status, info: this.info, reason });
  }
}

export const ANSWER_MS = 40;

/** Has a real state, loses turns when told to, and answers after `ANSWER_MS`. */
export class AnsweringCube extends ScriptedCube {
  truth = solvedState(cube);
  serial = 0;
  answers = true;
  /** Whether it has the fault of GAN cubes: a state sent at turn 255 says 0. */
  faultyAt255 = false;
  /** Requests sent and not answered yet, and the most there ever were. */
  open = 0;
  mostOpen = 0;
  get facelets() {
    return toFacelets(this.truth);
  }
  override async send(command: CubeCommand) {
    this.sent.push(command);
    if (command === "requestFacelets" && this.answers && this.answer.status === "sent") {
      this.mostOpen = Math.max(this.mostOpen, ++this.open);
      this.clock.setTimeout(() => {
        this.open--;
        if (this.status === "connected") this.report();
      }, ANSWER_MS);
    }
    return this.answer;
  }
  report() {
    const serial = this.serial & 255;
    this.emit({ type: "facelets", facelets: this.facelets, source: "device", deviceSerial: this.faultyAt255 && serial === 255 ? 0 : serial });
  }
  turn(move: QuarterTurn, { lose = false } = {}) {
    this.truth = applyMove(this.truth, move);
    this.serial++;
    if (!lose) this.emit({ type: "move", move, hostMoveMs: this.clock.now(), deviceSerial: this.serial & 255 });
  }
}

export function setUp(options: Partial<LabOptions> = {}) {
  const clock = new FakeClock(5000);
  const storage = new FakeStorage();
  const files: { name: string; text: string }[] = [];
  const cubes: ScriptedCube[] = [];
  const frames = new Set<() => void>();
  const startedAt = Date.parse("2026-01-31T09:30:00.000Z") - clock.now();
  const lab = new SmartCubeLab({
    cube,
    clock,
    wallClock: () => new Date(startedAt + clock.now()),
    app: { version: "0.0.1", commit: null },
    bluetoothSupported: true,
    createBluetoothCube: () => {
      cubes.push(new ScriptedCube(clock));
      return cubes.at(-1)!;
    },
    simulated: { batteryPercent: 80 },
    mac: createMacStore(() => storage),
    saveFile: (name, text) => void files.push({ name, text }),
    nextFrame: (callback) => {
      frames.add(callback);
      return () => void frames.delete(callback);
    },
    ...options,
  });
  const { actions } = lab;
  /** Every state the listeners were told about. */
  const seen: LabState[] = [];
  lab.subscribe(() => seen.push(lab.getState()));
  return {
    lab,
    actions,
    clock,
    storage,
    files,
    cubes,
    frames,
    seen,
    state: lab.getState,
    /** Connects the scripted cube. */
    connect() {
      actions.connect();
      cubes.at(-1)!.succeed();
      return cubes.at(-1)!;
    },
    runFrame() {
      for (const callback of [...frames]) {
        frames.delete(callback);
        callback();
      }
    },
  };
}

/** Lets promises that are already settled call back. */
export const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export const fileOf = (text: string, name = "synthetic.json") => new File([text], name, { type: "application/json" });
