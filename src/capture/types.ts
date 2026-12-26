/**
 * Capture files: one JSON object, UTF-8, holding a recording of raw device events.
 *
 * - Every field is always present. Unknown values are `null`, never left out.
 * - `events` is in arrival order, so `seq` rises. A gap in `seq` means events were
 *   not recorded. The first `seq` is usually not 0. One recording comes from one
 *   device object, which can reconnect part-way.
 * - `hostReceivedMs` can go backwards, and the first few can be before
 *   `startedAtHostMs`: see Order in device/types.ts. For pacing and durations, the
 *   time of an event is the highest of `startedAtHostMs` and every `hostReceivedMs`
 *   up to and including it. Store the raw values.
 * - Clocks are described in device/types.ts. Wall time of an event is roughly
 *   `startedAt + (hostReceivedMs - startedAtHostMs)`. `deviceMs` has no known
 *   relation to either until it is fitted.
 * - There is no MAC address, device name or hardware name, and nobody should add
 *   one. Text the user typed is kept as it is.
 * - Any change that could break a reader raises `version`. Readers must reject a
 *   version they do not know.
 *
 * Replaying. Call `startTracking(cube, capture)`, which uses `startState` and
 * `device`, then `track` every event in order. Sync status is not in the file: tracking
 * works it out again, but counts `discontinuities` from 0 and does not know the reason
 * for the status at the start.
 * - With a `startState`, the result is the state that was recorded in `endState`. One
 *   exception is an event that disagrees with moves from before the recording: the live
 *   session could notice that and say "lost", but a replay does not have those moves.
 *   Another is a long sleep of the page. The live session then distrusts its state until
 *   the next snapshot, but a sleep is not an event, so a replay does not know of it. If
 *   very many turns went unseen meanwhile, a replay can stay on the state before them.
 *   If recording stopped before that snapshot, `endState` is null and nothing else in the
 *   file tells of the sleep. Treat the end as unknown then, as the Lab does, even if
 *   tracking still says "synced".
 * - Without one, the status is "unknown" until a snapshot. A move that the live session
 *   was holding when recording began is not in the file. So the replay can become
 *   "synced" at another event, and be "synced" on another state than the live session
 *   had at that point. It can also end "lost" where `endState` has a state. Do not
 *   expect `endState`.
 *
 * In Python:
 *
 *     capture = json.load(open("capture.json", encoding="utf-8"))
 *     events = pandas.json_normalize(capture["events"])
 *     moves = events[events["type"] == "move"]
 *     seconds = (events["hostReceivedMs"].cummax() - capture["startedAtHostMs"]).clip(lower=0) / 1000
 */
import type { CubeDevice, DeviceEvent, DeviceInfo } from "../device/types";

export const CAPTURE_FORMAT = "smart-cube-capture";
export const CAPTURE_VERSION = 1;

/** What the user can add to a recording. */
export interface CaptureDetails {
  label: string | null;
  /** What the user meant to do, as typed. Not checked against the events. */
  expectedAlgorithm: string | null;
  notes: string | null;
}

export interface CaptureCubeState {
  /** 54 letters as described in cube/facelets.ts. */
  facelets: string;
  /** "device" for a snapshot from the cube, "accumulated" if moves were applied to one. */
  source: "device" | "accumulated";
  /**
   * The state includes every move up to this serial, so a replay can skip one that
   * arrives late. From 0 to 255. Null if the cube gives no serials.
   */
  deviceSerial: number | null;
}

export interface CaptureFile extends CaptureDetails {
  format: typeof CAPTURE_FORMAT;
  version: typeof CAPTURE_VERSION;
  app: {
    version: string;
    /** Git commit of the build, or null for a local build. */
    commit: string | null;
  };
  clocks: {
    host: { unit: "ms"; source: "performance.now" };
    device: { unit: "ms"; source: "cube" };
  };
  /** Wall time, ISO 8601 in UTC, such as "2026-01-31T09:30:00.000Z". */
  startedAt: string;
  /** Host clock at the same moment as `startedAt`. */
  startedAtHostMs: number;
  endedAtHostMs: number;
  /** The device when recording started. Later changes are in the events. */
  device: DeviceInfo | null;
  /** Both come from the tracker, and are null unless its status was "synced". */
  startState: CaptureCubeState | null;
  endState: CaptureCubeState | null;
  events: DeviceEvent[];
}

export const REPLAY_SPEEDS = [0.5, 1, 2, 5, 10] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

export interface Playback {
  /** "finished" once every event is delivered and `positionMs` reaches `durationMs`. */
  status: "paused" | "playing" | "finished";
  speed: ReplaySpeed;
  /** Events delivered so far. */
  position: number;
  eventCount: number;
  /** In recorded time, so not affected by speed. Never goes backwards. */
  positionMs: number;
  /** Until `endedAtHostMs`, or the last event if that is later. */
  durationMs: number;
}

/**
 * Plays a capture as if it were a cube.
 *
 * - `connect()` makes it ready, paused before the first event. The speed is 1, unless
 *   `setSpeed` was called first.
 * - It delivers recorded events only. A recorded "disconnected" is delivered like any
 *   other event and playback goes on. `status` is about the replay itself:
 *   "connected" from `connect()` until `disconnect()`.
 * - `info` starts as the capture's `device`, then follows the recorded events. Its
 *   `kind` and `capabilities` are the recorded cube's, but `send()` always answers
 *   "unsupported".
 * - It plays once. To start again, make a new device object and a new tracking, so
 *   that `seq` only ever rises within one object. It cannot reconnect either.
 */
export interface ReplayDevice extends CubeDevice {
  readonly kind: "replay";
  /** A new object whenever something changes. */
  readonly playback: Playback;
  /** Does nothing if playing, finished or not connected. */
  play(): void;
  /** Takes effect at once, even in the middle of several events due together. */
  pause(): void;
  /** Works in any status and keeps the position. */
  setSpeed(speed: ReplaySpeed): void;
  /** Called when `playback` changes. Returns the unsubscribe function. */
  subscribePlayback(listener: () => void): () => void;
}
