/**
 * Capture files: one JSON object, UTF-8, holding a recording of raw device events.
 *
 * - Every field is always present. Unknown values are `null`, never left out.
 * - `events` is in arrival order, so `seq` rises. A gap in `seq` means events were
 *   not recorded. The first `seq` is usually not 0.
 * - Clocks are described in device/types.ts. Wall time of an event is roughly
 *   `startedAt + (hostReceivedMs - startedAtHostMs)`. `deviceMs` has no known
 *   relation to either until it is fitted.
 * - There is no MAC address or device name, and nobody should add one.
 * - Any change that could break a reader raises `version`. Readers must reject a
 *   version they do not know.
 *
 * In Python:
 *
 *     capture = json.load(open("capture.json", encoding="utf-8"))
 *     events = pandas.json_normalize(capture["events"])
 *     moves = events[events["type"] == "move"]
 */
import type { DeviceEvent, DeviceInfo } from "../device/types";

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
  /** Null when the state was not known to be in sync. */
  startState: CaptureCubeState | null;
  endState: CaptureCubeState | null;
  events: DeviceEvent[];
}
