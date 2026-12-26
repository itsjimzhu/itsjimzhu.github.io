/**
 * The contract between the Smart Cube Lab screens and the code behind them.
 * Screens render `LabState` and call `LabActions`, and never touch a device.
 *
 * `LabController` fits React's `useSyncExternalStore(lab.subscribe, lab.getState)`.
 */
import type { CaptureCubeState, CaptureDetails, Playback, ReplaySpeed } from "../capture/types";
import type { QuarterTurn } from "../cube/moves";
import type {
  ConnectionEvent,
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

/** How long a state request may wait before it counts as unanswered. */
export const STATE_REQUEST_TIMEOUT_MS = 3000;

/**
 * During a replay, `status` and `info` are the recorded cube's: they start from the
 * capture's `device` and follow its connection events.
 */
export interface LabConnection {
  /** Which kind of cube is in use, or null before one is chosen. */
  kind: DeviceKind | null;
  status: ConnectionStatus;
  /** Progress while connecting, such as "Reading advertisements". */
  progress: string | null;
  /** Shown on screen only, never logged or exported. */
  deviceName: string | null;
  info: DeviceInfo | null;
  /**
   * Why the last connection or attempt ended. Null unless `status` is "disconnected",
   * and null before the first attempt and after leaving a replay.
   */
  endReason: ConnectionEvent["reason"];
}

/** Set while a connection attempt is waiting for the user to enter a MAC address. */
export interface LabMacPrompt {
  deviceName: string | null;
  /** The address entered last time may have been wrong. */
  isRetry: boolean;
}

/**
 * - "idle": nothing asked, or the answer arrived.
 * - "waiting": asked, and no facelets have arrived since.
 * - "unanswered": none arrived within `STATE_REQUEST_TIMEOUT_MS`. A late answer, a new
 *   request or a disconnection clears it.
 * Checks that the controller makes by itself while in sync are not shown here, unless two
 * in a row get no answer: then this is "unanswered", and "in sync" must not be claimed.
 * "accumulated" facelets do not count as an answer: they come from software.
 */
export type LabStateRequest = "idle" | "waiting" | "unanswered";

/** The controller runs device/tracker.ts and copies its results here. */
export interface LabCube {
  /** Our tracked state, or null if unknown. Only trust it when `sync` is "synced". */
  current: CaptureCubeState | null;
  /** The last state reported to us, whatever its source. */
  lastReport: FaceletsEvent | null;
  /**
   * The tracker's `snapshotMatched`. Null if they could not be compared, as after
   * missing moves, or `lastReport` did not come from the cube itself.
   */
  lastReportMatched: boolean | null;
  sync: SyncStatus;
  syncReason: SyncReason | null;
  /** See `Tracking` in device/tracker.ts for exactly what these two mean. */
  missedMoves: number | null;
  discontinuities: number;
  request: LabStateRequest;
  lastMove: MoveEvent | null;
  /** Moves reported since connecting. */
  moveCount: number;
}

export interface LabLog {
  /** Everything except gyro samples, and checks in sync that found nothing new. Oldest first. */
  events: readonly DeviceEvent[];
  /** Kept apart because gyro samples would push everything else out. Oldest first. */
  gyro: readonly GyroEvent[];
}

/**
 * Losing the connection, or disconnecting, does not stop a recording: the loss and
 * any reconnection are part of it. For that, `connect()` must reuse the same device
 * object, so that `seq` keeps rising. Changing to another kind of cube, or loading
 * a replay, stops the recording and keeps it.
 */
export interface LabRecording extends CaptureDetails {
  /** "stopped" means a finished recording is waiting to be exported or discarded. */
  status: "none" | "recording" | "stopped";
  eventCount: number;
  /**
   * Time from start until now, or until it stopped. Never goes backwards. While
   * recording, the controller updates it at least once a second, even if no events
   * arrive or the cube is disconnected. If the page was paused, the next update
   * catches up.
   */
  durationMs: number;
  startState: CaptureCubeState | null;
  endState: CaptureCubeState | null;
  /**
   * Whether the cube itself confirmed `startState` and `endState` when the recording started
   * and stopped. Null before that, and while its answer is awaited, which takes a second at
   * most. Until then the state, the counts and the duration can still change. False if it
   * did not answer or could not be asked: a turn lost just before would not have shown.
   */
  startChecked: boolean | null;
  endChecked: boolean | null;
  /** Breaks in tracking since this recording started: the rise in `cube.discontinuities`. */
  discontinuities: number;
  /**
   * True once the file was handed to the browser, which does not say whether it was saved.
   * Editing its details makes it false.
   */
  exported: boolean;
  /** The user said that the exported file is in the downloads. */
  fileSeen: boolean;
}

export interface LabReplay extends CaptureDetails, Omit<Playback, "status"> {
  status: "none" | Playback["status"];
  fileName: string | null;
}

export interface LabMessage {
  /** Differs for each message, so a repeated one is still announced. */
  id: number;
  kind: "info" | "problem";
  text: string;
}

/**
 * Never changed in place. An object or array whose contents did not change is the same
 * one as before. So a gyro sample replaces `gyro`, `log` and `log.gyro`, and
 * `recording` while recording, but not `connection`, `cube` or `log.events`.
 */
export interface LabState {
  /** False if this browser has no Web Bluetooth, so that `connect()` cannot work. */
  bluetoothSupported: boolean;
  /** Whether this browser has saved the cube's address. The address itself is never in here. */
  macRemembered: boolean;
  connection: LabConnection;
  macPrompt: LabMacPrompt | null;
  cube: LabCube;
  batteryPercent: number | null;
  gyro: GyroEvent | null;
  log: LabLog;
  recording: LabRecording;
  replay: LabReplay;
  /**
   * The controller clears it when it no longer applies, such as a connection problem
   * once connected.
   */
  message: LabMessage | null;
}

/**
 * Actions never throw. Results and failures appear in `LabState`, and an action
 * that makes no sense right now does nothing. Cancelling is not a failure, so it
 * shows no problem message.
 */
export interface LabActions {
  /** Opens the browser's Bluetooth chooser, so call it directly in a click handler. */
  connect(): void;
  /** Also cancels a connection attempt, and leaves the simulated cube or a replay. */
  disconnect(): void;
  /**
   * Asks for facelets and sets `cube.request`. Does nothing while one is waiting. If
   * the request cannot be sent, `cube.request` stays "idle" and a message says why.
   * Not available in a replay, or without `info.capabilities.commands.requestFacelets`.
   */
  requestState(): void;
  /**
   * Answers `macPrompt`. A badly formed address keeps the prompt open with a message.
   * The address is saved in this browser once a connection with it succeeds. After that
   * it is used without a prompt, unless it may have been wrong.
   */
  submitMac(mac: string): void;
  /** Cancels the whole connection attempt. */
  cancelMac(): void;
  /** Removes the saved address from this browser. The current connection carries on. */
  forgetMac(): void;

  /** Replaces the current cube with a solved simulated one. */
  startSimulatedCube(): void;
  turnSimulatedCube(move: QuarterTurn): void;

  /**
   * Replaces a recording that was exported and whose file was seen. If another is waiting,
   * does nothing and shows a message, so ask about the file first. The same goes if no cube is connected, or in a replay.
   * Details typed while `status` is "none" are kept. Replacing an exported recording
   * clears them.
   */
  startRecording(): void;
  /** Stops at once. `endChecked` follows within a second. */
  stopRecording(): void;
  /** Works before, during and after recording, until discarded. */
  editRecording(details: Partial<CaptureDetails>): void;
  /**
   * Saves the stopped recording as a JSON file and keeps it. If the file lacks anything,
   * a message says what, and `exported` stays false.
   */
  exportRecording(): void;
  /** The user has seen the exported file, so the recording may be replaced or left behind. */
  confirmFile(): void;
  /** Throws away the recording, running or stopped. The screen asks first unless `fileSeen`. */
  discardRecording(): void;

  /**
   * Loads a capture file, paused at the start. This first stops and keeps a running
   * recording, then disconnects any cube. If the file cannot be read, nothing changes
   * except that a message appears.
   */
  loadReplay(file: File): void;
  /** Starts again from the beginning if finished. */
  playReplay(): void;
  pauseReplay(): void;
  /** Goes back to the start, paused, with a new device object and tracking. */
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
  /**
   * The saved address, to fill in the prompt with. It is not in `LabState`, so that it
   * cannot end up anywhere else by accident. Never store, log or record it.
   */
  rememberedMac(): string | null;
  readonly actions: LabActions;
}
