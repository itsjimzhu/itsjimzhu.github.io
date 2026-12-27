/**
 * The contract between a cube (Bluetooth, simulated or replayed) and the rest of
 * the app. Events are plain JSON: capture files store them unchanged.
 *
 * Clocks. There are two, and they are never mixed:
 * - Host: `performance.now()` in milliseconds. Fields start with `host`.
 * - Device: the cube's own clock in milliseconds, from an arbitrary zero, and it
 *   drifts against the host. The field is `deviceMs`.
 * A time nobody reported is `null`. Never fill it in with an estimate.
 *
 * Order. `seq` is the order in which this app received events. `deviceSerial` is
 * the cube's own counter, which wraps. Use `seq` to order events. Only
 * device/tracker.ts should interpret `deviceSerial`.
 * - `hostReceivedMs` can go backwards. After recovering a missed move, the library
 *   releases the newer moves it held back, with their older times: serials 11, 12
 *   and 13 can have times 1000, 1200 and 1100. Keep the values as they are. For
 *   pacing and durations use the running maximum: the highest value so far.
 * - A snapshot can arrive before moves it includes, or after moves it does not.
 *
 * State. Devices report only what they observe. Whether our state can be trusted is
 * worked out by device/tracker.ts, never by a device.
 *
 * Privacy. Captures are shared, so no event may hold the MAC address, or the
 * Bluetooth or hardware name: GAN cubes put the end of the MAC address in both.
 * Error messages must not contain them either. Build each event from named fields:
 * spreading a library event would copy the hardware name, and types do not catch it.
 */
import type { QuarterTurn } from "../cube/moves";

export type DeviceKind = "bluetooth" | "simulated" | "replay";

export type ConnectionStatus = "disconnected" | "connecting" | "connected";

/** Requests a device may support. Facelets, battery and info arrive later as events. */
export type CubeCommand = "requestFacelets" | "requestBattery" | "requestInfo";

export interface DeviceCapabilities {
  gyro: boolean;
  battery: boolean;
  commands: Record<CubeCommand, boolean>;
}

export interface DeviceInfo {
  kind: DeviceKind;
  /** Library protocol id, such as "gan-gen2". It decides how to read clocks and serials. */
  protocol: string | null;
  hardwareVersion: string | null;
  softwareVersion: string | null;
  /** What the driver claims. It can change after connecting: see `InfoEvent`. */
  capabilities: DeviceCapabilities;
}

interface EventBase {
  /**
   * Starts at 0 for each device object, then rises by 1 per event, including across
   * reconnections. A replay keeps the recorded values, which start anywhere and may
   * have gaps, but still rise.
   */
  seq: number;
  /**
   * When the app received the data. For a recovered move this is the recovery, not
   * the turn. It can be lower than in the event before: see Order at the top.
   */
  hostReceivedMs: number;
  /**
   * The cube's clock. Currently only moves can have one.
   * On "gan-gen2" the library adds up intervals between moves, and uses host time
   * for an interval the cube reports as 0. It does not say when it did so.
   * The clock can restart whenever the cube connects, and does on "gan-gen2", so
   * never compare values from before and after a "connected" event.
   */
  deviceMs: number | null;
}

export interface ConnectionEvent extends EventBase {
  type: "connection";
  status: ConnectionStatus;
  /** Set when `status` is "connected", otherwise null. */
  info: DeviceInfo | null;
  /**
   * Set when `status` is "disconnected", otherwise null.
   * - "requested": `disconnect()` was called while connected.
   * - "lost": the connection ended and nobody asked for it.
   * - "cancelled": the user gave up while connecting.
   * - "failed": connecting did not work.
   */
  reason: "requested" | "lost" | "cancelled" | "failed" | null;
}

/** Newer device details, for example once the cube says whether it has a gyro. */
export interface InfoEvent extends EventBase {
  type: "info";
  info: DeviceInfo;
}

export interface MoveEvent extends EventBase {
  type: "move";
  /** An outer-face turn relative to the core. A half turn arrives as two of these. */
  move: QuarterTurn;
  /** When the turn was reported live. Null if it was missed and recovered later. */
  hostMoveMs: number | null;
  /**
   * Counts state changes, one per move. Compare it modulo 256: on GAN cubes, live
   * values can have 16 bits and recovered ones 8. Pass on what the library gives.
   */
  deviceSerial: number | null;
}

export interface FaceletsEvent extends EventBase {
  type: "facelets";
  /** 54 letters as described in cube/facelets.ts. Not validated: use `parseFacelets`. */
  facelets: string;
  /**
   * - "device": the driver decoded a state sent by the cube. This is the only value
   *   that is independent evidence that our tracked state is right. A simulated
   *   cube's own state counts as this.
   * - "accumulated": software built it by applying moves to an earlier state.
   * - "unknown": the driver did not say. Treat it like "accumulated".
   */
  source: "device" | "accumulated" | "unknown";
  /**
   * The state includes every move up to this serial. The snapshot can arrive before
   * some of those moves, or late, after moves with a higher serial.
   * GAN cubes have a fault: for the state after move 255 they give 0. Pass that on too.
   */
  deviceSerial: number | null;
}

export interface GyroEvent extends EventBase {
  type: "gyro";
  /**
   * Raw and uncalibrated. GAN axes: +x red, +y blue, +z white, right-handed. It turns the
   * cube's axes into the room's, and which way the room's lie is not known.
   *
   * On "gan-gen4" samples come in pairs, about every 90 ms, and the second of a pair is
   * usually the older one, by about 10 ms. So there are about 11 looks a second, not 21. To
   * follow the cube use the first of each pair, or it twitches backwards.
   */
  quaternion: { x: number; y: number; z: number; w: number };
  /** Driver units, which are undocumented. */
  angularVelocity: { x: number; y: number; z: number } | null;
}

export interface BatteryEvent extends EventBase {
  type: "battery";
  /** 0 to 100. */
  percent: number;
}

/**
 * The tracker's verdict on our state: see device/tracker.ts. "unknown" until a device
 * snapshot arrives. After "lost", only a new device snapshot restores "synced".
 *
 * "synced" does not prove that the cube is still reporting. While the Gen3 and Gen4
 * drivers try to recover a move they hold back all later ones, say nothing, and
 * disconnect if it takes too long. Snapshots still arrive, so requesting one shows it.
 */
export type SyncStatus = "unknown" | "synced" | "lost";

export type SyncReason =
  /** Connected, and waiting for the first snapshot. */
  | "connected"
  /** A snapshot agreed with our state, or could not be compared, as after missing moves. */
  | "snapshot"
  /**
   * A snapshot disagreed, and missing moves that we know of do not explain it. "synced"
   * if we adopted it, "lost" if it is in doubt.
   */
  | "snapshot-mismatch"
  /** A device snapshot was not a possible cube. */
  | "invalid-facelets"
  | "missing-moves"
  | "disconnected";

export interface ErrorEvent extends EventBase {
  type: "error";
  code: "connection-failed" | "command-failed" | "unexpected-data";
  /** Plain English. Must not contain a MAC address or device name. */
  message: string;
}

export type DeviceEvent =
  | ConnectionEvent
  | InfoEvent
  | MoveEvent
  | FaceletsEvent
  | GyroEvent
  | BatteryEvent
  | ErrorEvent;

export type CommandResult =
  /** Handed to the cube. This does not mean it answered. */
  | { status: "sent" }
  | { status: "unsupported" }
  | { status: "not-connected" }
  | { status: "failed"; message: string };

export interface MacRequest {
  /** For showing to the user. Do not log or record it. */
  deviceName: string | null;
  /**
   * True if this device object's last attempt used an address the user entered and
   * then failed, so the address may be wrong. Each attempt asks at most once.
   */
  isRetry: boolean;
}

export interface ConnectOptions {
  /**
   * Called at most once per attempt, if the cube's MAC address cannot be found.
   * Resolving null cancels the attempt, exactly as aborting `signal` does.
   */
  requestMac?: (request: MacRequest) => Promise<string | null>;
  /** Short progress text for the user. */
  onProgress?: (message: string) => void;
  /** Aborting cancels the attempt. It has no effect once connected. */
  signal?: AbortSignal;
}

export interface CubeDevice {
  readonly kind: DeviceKind;
  readonly status: ConnectionStatus;
  /** Null unless connected. */
  readonly info: DeviceInfo | null;
  /** Bluetooth name, for display only. It is private: see the note at the top. */
  readonly name: string | null;

  /**
   * Resolves once connected and rejects on failure or cancellation. Bluetooth needs
   * a user gesture, so call this directly in a click handler, before any `await`.
   * Then send "requestFacelets", because nothing else promises a first snapshot.
   *
   * These events follow, in this order, and before the promise settles. A replay is
   * the exception: it never adds events of its own.
   *
   * | What happens | Events | Promise |
   * |---|---|---|
   * | Connects | "connecting", "connected" | resolves |
   * | Cancelled | "connecting", "disconnected" with "cancelled" | rejects with an `AbortError` |
   * | Fails | "connecting", error "connection-failed", "disconnected" with "failed" | rejects with an `Error` |
   * | `signal` already aborted | none | rejects with an `AbortError` |
   * | Not disconnected when called | none | rejects with an `Error` |
   * | Connection lost later | "disconnected" with "lost" | already resolved |
   *
   * Cancelled means that `signal` was aborted, `requestMac` gave null, the user closed
   * the browser's chooser, or `disconnect()` was called while connecting. It takes
   * effect at once, without waiting for the library, which can carry on for many
   * seconds. After it, `requestMac` and `onProgress` are not called. If the library
   * connects anyway, disconnect it and emit nothing, and do not let that clean-up
   * break a newer attempt.
   *
   * After "disconnected" there are no events until the next "connecting". Drop any
   * that an old connection still delivers.
   */
  connect(options?: ConnectOptions): Promise<void>;
  /**
   * Emits "disconnected" with "requested", or cancels an attempt as described above.
   * Does nothing if already disconnected. Never rejects.
   */
  disconnect(): Promise<void>;
  /** Never rejects. An unsupported command does nothing and says so. */
  send(command: CubeCommand): Promise<CommandResult>;
  /**
   * Calls the listener once per event, in `seq` order, and returns the unsubscribe
   * function. Past events are not repeated, so subscribe before connecting.
   *
   * A replay delivers recorded events unchanged, with their original `seq` and
   * times. Consumers must therefore read times from events, not from the clock.
   */
  subscribe(listener: (event: DeviceEvent) => void): () => void;
}

/**
 * A made-up cube for tests and for using the app without a real one. It behaves like
 * a cube with serials: they rise by 1 per turn and wrap from 255 to 0. It sends a
 * snapshot, with `source` "device", only when asked.
 */
export interface SimulatedCubeDevice extends CubeDevice {
  readonly kind: "simulated";
  /**
   * Turns the cube and reports the move. While disconnected the cube still turns and
   * counts, but nothing is reported, as with a real one.
   */
  turn(move: QuarterTurn): void;
  /** The next `count` turns happen and are counted, but are never reported. */
  loseNextMoves(count: number): void;
  /** Ends the connection with reason "lost". Does nothing if not connected. */
  loseConnection(): void;
}
