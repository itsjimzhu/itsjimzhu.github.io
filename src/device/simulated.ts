import { SOLVED_FACELETS } from "../cube/facelets";
import type { QuarterTurn } from "../cube/moves";
import { applyMove, parseFacelets, toFacelets, type CubeState, type KPuzzle } from "../cube/state";
import { EventDelivery } from "./delivery";
import type {
  CommandResult,
  ConnectionEvent,
  ConnectionStatus,
  ConnectOptions,
  CubeCommand,
  DeviceEvent,
  DeviceInfo,
  GyroEvent,
  SimulatedCubeDevice,
} from "./types";

/** Passed in, so that tests need no real time. Milliseconds, on the host clock. */
export interface Clock {
  /** `performance.now()` in the app. */
  now(): number;
  setTimeout(callback: () => void, delayMs: number): number;
  clearTimeout(id: number): void;
}

export type GyroSample = Pick<GyroEvent, "quaternion" | "angularVelocity">;

export interface SimulatedCubeOptions {
  cube: KPuzzle;
  clock: Clock;
  /** Solved if left out. The constructor throws if a cube cannot look like this. */
  facelets?: string;
  /** 0 to 100, sent when asked. If left out, the cube has no battery reading. */
  batteryPercent?: number;
  /**
   * Sends a sample every `intervalMs` while connected. If left out, there is no gyro.
   * `sample` gets the time since connecting. By default the cube turns slowly.
   */
  gyro?: { intervalMs: number; sample?: (elapsedMs: number) => GyroSample };
  /** Imitates a fault of GAN cubes: a snapshot sent while the turn counter is at 255 says 0. */
  faultyAt255?: boolean;
}

type Details<E> = E extends DeviceEvent ? Omit<E, "seq" | "hostReceivedMs"> : never;

/** See `SimulatedCubeDevice`. Events are delivered at once, before the method returns. */
export class SimulatedCube implements SimulatedCubeDevice {
  readonly kind = "simulated";
  readonly name = null;
  #options: SimulatedCubeOptions;
  #status: ConnectionStatus = "disconnected";
  #info: DeviceInfo;
  #state: CubeState;
  #serial = 0;
  #toLose = 0;
  #seq = 0;
  #connectedAtMs = 0;
  #gyroTimer: number | null = null;
  #delivery = new EventDelivery();

  constructor(options: SimulatedCubeOptions) {
    const { cube, facelets = SOLVED_FACELETS, batteryPercent, gyro } = options;
    const parsed = parseFacelets(cube, facelets);
    if (!parsed.ok) throw new Error(parsed.problem.message);
    if (batteryPercent !== undefined && !(batteryPercent >= 0 && batteryPercent <= 100)) {
      throw new Error("batteryPercent must be from 0 to 100.");
    }
    if (gyro && !(gyro.intervalMs > 0)) throw new Error("gyro.intervalMs must be above 0.");
    const battery = batteryPercent !== undefined;
    this.#options = options;
    this.#state = parsed.state;
    this.#info = {
      kind: this.kind,
      protocol: null,
      hardwareVersion: null,
      softwareVersion: null,
      capabilities: {
        gyro: gyro !== undefined,
        battery,
        commands: { requestFacelets: true, requestBattery: battery, requestInfo: true },
      },
    };
  }

  get status(): ConnectionStatus {
    return this.#status;
  }

  get info(): DeviceInfo | null {
    return this.#status === "connected" ? this.#info : null;
  }

  async connect({ signal }: ConnectOptions = {}): Promise<void> {
    if (signal?.aborted) throw cancelled();
    if (this.#status !== "disconnected") throw new Error("The simulated cube is already connected.");
    this.#setStatus("connecting", null);
    // A listener may have cancelled just now.
    if (signal?.aborted) this.#end("cancelled");
    if (this.status !== "connecting") throw cancelled();
    this.#connectedAtMs = this.#options.clock.now();
    this.#scheduleGyro(1);
    this.#setStatus("connected", null);
  }

  async disconnect(): Promise<void> {
    this.#end(this.#status === "connecting" ? "cancelled" : "requested");
  }

  loseConnection(): void {
    if (this.#status === "connected") this.#end("lost");
  }

  loseNextMoves(count: number): void {
    this.#toLose = count;
  }

  turn(move: QuarterTurn): void {
    this.#state = applyMove(this.#state, move);
    this.#serial = (this.#serial + 1) & 255;
    if (this.#toLose > 0) {
      this.#toLose -= 1;
      return;
    }
    if (this.#status !== "connected") return;
    const now = this.#options.clock.now();
    this.#emit({
      type: "move",
      deviceMs: now - this.#connectedAtMs,
      move,
      hostMoveMs: now,
      deviceSerial: this.#serial,
    });
  }

  async send(command: CubeCommand): Promise<CommandResult> {
    if (this.#status !== "connected") return { status: "not-connected" };
    if (!this.#info.capabilities.commands[command]) return { status: "unsupported" };
    switch (command) {
      case "requestFacelets":
        this.#emit({
          type: "facelets",
          deviceMs: null,
          facelets: toFacelets(this.#state),
          source: "device",
          deviceSerial: this.#options.faultyAt255 && this.#serial === 255 ? 0 : this.#serial,
        });
        break;
      case "requestBattery":
        this.#emit({ type: "battery", deviceMs: null, percent: this.#options.batteryPercent! });
        break;
      case "requestInfo":
        this.#emit({ type: "info", deviceMs: null, info: this.#info });
        break;
    }
    return { status: "sent" };
  }

  subscribe(listener: (event: DeviceEvent) => void): () => void {
    return this.#delivery.subscribe(listener);
  }

  #end(reason: NonNullable<ConnectionEvent["reason"]>): void {
    if (this.#status === "disconnected") return;
    if (this.#gyroTimer !== null) this.#options.clock.clearTimeout(this.#gyroTimer);
    this.#gyroTimer = null;
    this.#setStatus("disconnected", reason);
  }

  #setStatus(status: ConnectionStatus, reason: ConnectionEvent["reason"]): void {
    this.#status = status;
    this.#emit({ type: "connection", deviceMs: null, status, info: this.info, reason });
  }

  /** Sample `n` is due at n intervals after connecting, so delays do not add up. */
  #scheduleGyro(n: number): void {
    const { clock, gyro } = this.#options;
    if (!gyro) return;
    const { intervalMs, sample = slowTurn } = gyro;
    const dueMs = this.#connectedAtMs + n * intervalMs;
    this.#gyroTimer = clock.setTimeout(() => {
      const elapsedMs = clock.now() - this.#connectedAtMs;
      // After a stall, skip the samples that were missed.
      this.#scheduleGyro(Math.max(n, Math.floor(elapsedMs / intervalMs)) + 1);
      const { quaternion, angularVelocity } = sample(elapsedMs);
      this.#emit({ type: "gyro", deviceMs: null, quaternion, angularVelocity });
    }, dueMs - clock.now());
  }

  #emit(details: Details<DeviceEvent>): void {
    this.#delivery.send({ ...details, seq: this.#seq++, hostReceivedMs: this.#options.clock.now() });
  }
}

function cancelled(): DOMException {
  return new DOMException("Connecting was cancelled.", "AbortError");
}

/** Turns about the white axis once every 8 seconds. */
function slowTurn(elapsedMs: number): GyroSample {
  const halfAngle = (elapsedMs / 8000) * Math.PI;
  return { quaternion: { x: 0, y: 0, z: Math.sin(halfAngle), w: Math.cos(halfAngle) }, angularVelocity: null };
}
