/**
 * The contract between the Smart Cube Lab screens and the code behind them.
 * Screens render `LabState` and call `LabActions`, and never touch a device.
 *
 * `LabController` fits React's `useSyncExternalStore(lab.subscribe, lab.getState)`.
 */
import type { CaptureCubeState, CaptureDetails } from "../capture/types";
import type { QuarterTurn } from "../cube/moves";
import type {
  ConnectionStatus,
  DeviceEvent,
  DeviceInfo,
  DeviceKind,
  FaceletsEvent,
  GyroEvent,
  MoveEvent,
  SyncReason,
  SyncStatus,
} from "../device/types";

/** Most entries kept in `LabLog`. Recordings are not limited by these. */
export const EVENT_LOG_LIMIT = 500;
export const GYRO_LOG_LIMIT = 100;

export const REPLAY_SPEEDS = [0.5, 1, 2, 5, 10] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

export interface LabConnection {
  /** Which kind of cube is in use, or null before one is chosen. */
  kind: DeviceKind | null;
  status: ConnectionStatus;
  /** Progress while connecting, such as "Reading advertisements". */
  progress: string | null;
  /** Shown on screen only, never logged or exported. */
  deviceName: string | null;
  info: DeviceInfo | null;
}

/** Set while a connection attempt is waiting for the user to enter a MAC address. */
export interface LabMacPrompt {
  deviceName: string | null;
  isRetry: boolean;
}

export interface LabCube {
  /** Our tracked state, or null if unknown. Only trust it when `sync` is "synced". */
  current: CaptureCubeState | null;
  /** The last state reported to us, whatever its source. */
  lastReport: FaceletsEvent | null;
  /** Whether `lastReport` matched the tracked state. Null if there was nothing to compare. */
  lastReportMatched: boolean | null;
  sync: SyncStatus;
  syncReason: SyncReason | null;
  lastMove: MoveEvent | null;
  /** Quarter turns since connecting. */
  moveCount: number;
}

export interface LabLog {
  /** Everything except gyro samples, oldest first. */
  events: readonly DeviceEvent[];
  /** Kept apart because gyro samples would push everything else out. Oldest first. */
  gyro: readonly GyroEvent[];
}

export interface LabRecording extends CaptureDetails {
  /** "stopped" means a finished recording is waiting to be exported or discarded. */
  status: "none" | "recording" | "stopped";
  eventCount: number;
  /** Time from start until now, or until it stopped. */
  durationMs: number;
  startState: CaptureCubeState | null;
  endState: CaptureCubeState | null;
  /** True once the stopped recording has been exported. */
  exported: boolean;
}

export interface LabReplay extends CaptureDetails {
  status: "none" | "paused" | "playing" | "finished";
  fileName: string | null;
  speed: ReplaySpeed;
  /** Events delivered so far. */
  position: number;
  eventCount: number;
  /** In recorded time, so not affected by speed. */
  positionMs: number;
  durationMs: number;
}

export interface LabMessage {
  /** Differs for each message, so a repeated one is still announced. */
  id: number;
  kind: "info" | "problem";
  text: string;
}

export interface LabState {
  connection: LabConnection;
  macPrompt: LabMacPrompt | null;
  cube: LabCube;
  batteryPercent: number | null;
  gyro: GyroEvent | null;
  log: LabLog;
  recording: LabRecording;
  replay: LabReplay;
  message: LabMessage | null;
}

/**
 * Actions never throw. Results and failures appear in `LabState`, and an action
 * that makes no sense right now does nothing.
 */
export interface LabActions {
  /** Opens the browser's Bluetooth chooser, so call it directly in a click handler. */
  connect(): void;
  /** Also cancels a connection attempt, and leaves the simulated cube or a replay. */
  disconnect(): void;
  /** Asks for facelets. Check `info.capabilities.commands.requestFacelets` first. */
  requestState(): void;
  /** Answers `macPrompt`. A badly formed address keeps the prompt open with a message. */
  submitMac(mac: string): void;
  cancelMac(): void;

  /** Replaces the current cube with a solved simulated one. */
  startSimulatedCube(): void;
  turnSimulatedCube(move: QuarterTurn): void;

  startRecording(): void;
  stopRecording(): void;
  /** Works before, during and after recording, until discarded. */
  editRecording(details: Partial<CaptureDetails>): void;
  /** Saves the stopped recording as a JSON file and keeps it. */
  exportRecording(): void;
  discardRecording(): void;

  /** Disconnects any cube and loads a capture file, paused at the start. */
  loadReplay(file: File): void;
  /** Starts again from the beginning if finished. */
  playReplay(): void;
  pauseReplay(): void;
  restartReplay(): void;
  setReplaySpeed(speed: ReplaySpeed): void;

  dismissMessage(): void;
}

export interface LabController {
  /** Returns the same object until something changes. Treat it as immutable. */
  getState(): LabState;
  /**
   * Returns the unsubscribe function. Gyro samples arrive many times a second, so
   * the controller may combine updates, but at most one animation frame late.
   */
  subscribe(listener: () => void): () => void;
  readonly actions: LabActions;
}
