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
 * the cube's own counter, which wraps. Use `seq` to order events, and
 * `deviceSerial` only to match moves with facelets or to spot missing moves.
 *
 * Privacy. Captures are shared, so no event may hold the MAC address, or the
 * Bluetooth or hardware name: GAN cubes put the end of the MAC address in both.
 * Error messages must not contain them either.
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
  /** Starts at 0 for each device object, then rises by 1 per event, including across reconnections. */
  seq: number;
  /** When the app received the data. For a recovered move this is the recovery, not the turn. */
  hostReceivedMs: number;
  /**
   * The cube's clock. Currently only moves can have one.
   * On "gan-gen2" the library adds up intervals between moves, and uses host time
   * for an interval the cube reports as 0. It does not say when it did so.
   */
  deviceMs: number | null;
}

export interface ConnectionEvent extends EventBase {
  type: "connection";
  status: ConnectionStatus;
  /** Set when `status` is "connected", otherwise null. */
  info: DeviceInfo | null;
  /** Set when `status` is "disconnected", otherwise null. "lost" means nobody asked for it. */
  reason: "requested" | "lost" | "failed" | null;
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
   * Counts state changes. GAN counters must be compared modulo 256: live values
   * can be wider than recovered ones.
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
   * The state includes every move up to this serial. It can arrive before a missed
   * move is recovered, so compare serials before applying later-arriving moves.
   */
  deviceSerial: number | null;
}

export interface GyroEvent extends EventBase {
  type: "gyro";
  /** Raw and uncalibrated. GAN axes: +x red, +y blue, +z white, right-handed. */
  quaternion: { x: number; y: number; z: number; w: number };
  /** Driver units, which are undocumented. */
  angularVelocity: { x: number; y: number; z: number } | null;
}

export interface BatteryEvent extends EventBase {
  type: "battery";
  /** 0 to 100. */
  percent: number;
}

/** "unknown" until a device snapshot arrives. After "lost", only a new snapshot restores "synced". */
export type SyncStatus = "unknown" | "synced" | "lost";

export type SyncReason =
  | "connected"
  | "snapshot"
  | "snapshot-mismatch"
  | "invalid-facelets"
  | "missing-moves"
  | "disconnected";

/**
 * Whether tracked state can be trusted. The library reports no such thing: the
 * device implementation works it out from serials and snapshots.
 */
export interface SyncEvent extends EventBase {
  type: "sync";
  status: SyncStatus;
  reason: SyncReason;
  /** For "missing-moves", if serials show how many. The count is modulo the serial's range. */
  missedMoves: number | null;
}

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
  | SyncEvent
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
  /** True when an earlier request in this attempt went unanswered. */
  isRetry: boolean;
}

export interface ConnectOptions {
  /** Called if the cube's MAC address cannot be found. Resolve null to give up. */
  requestMac?: (request: MacRequest) => Promise<string | null>;
  /** Short progress text for the user. */
  onProgress?: (message: string) => void;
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
   */
  connect(options?: ConnectOptions): Promise<void>;
  /** Safe to call when already disconnected. */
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
