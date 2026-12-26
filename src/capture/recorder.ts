import { toFacelets } from "../cube/state";
import type { Tracking } from "../device/tracker";
import type { DeviceEvent } from "../device/types";
import {
  CAPTURE_FORMAT,
  CAPTURE_VERSION,
  type CaptureCubeState,
  type CaptureDetails,
  type CaptureFile,
} from "./types";

export interface RecordingStart extends Pick<CaptureFile, "app" | "startedAtHostMs" | "device" | "startState"> {
  /** The wall time at `startedAtHostMs`. */
  startedAt: Date;
  details?: Partial<CaptureDetails>;
}

/** The tracked state as a recording stores it, or null if it cannot be trusted. */
export function captureState({ status, state, source, serial }: Tracking): CaptureCubeState | null {
  if (status !== "synced" || !state || !source) return null;
  return { facelets: toFacelets(state), source, deviceSerial: serial };
}

/** The later time. Leaves out one that is not a real number, which would spoil every later sum. */
function later(knownMs: number, ms: number): number {
  return Math.abs(ms) <= Number.MAX_SAFE_INTEGER ? Math.max(knownMs, ms) : knownMs;
}

/**
 * One recording. Adding an event takes the same time however long it gets.
 *
 * Events are kept as they are, not copied, so nobody may change one after adding it.
 */
export class Recorder {
  #start: RecordingStart;
  #details: CaptureDetails;
  #events: DeviceEvent[] = [];
  #lastSeq = -1;
  /** The highest host time seen: see Order in device/types.ts. */
  #latestMs: number;
  #end: { endedAtHostMs: number; endState: CaptureCubeState | null } | null = null;

  /** Throws if the start time is not real: the file could not be read back. */
  constructor(start: RecordingStart) {
    if (Number.isNaN(start.startedAt.getTime()) || !Number.isFinite(start.startedAtHostMs)) {
      throw new Error("A recording needs a real start time.");
    }
    this.#start = start;
    this.#latestMs = start.startedAtHostMs;
    this.#details = { label: null, expectedAlgorithm: null, notes: null, ...start.details };
  }

  get eventCount(): number {
    return this.#events.length;
  }

  /**
   * Ignored once stopped. Throws if the event is not from the device object being
   * recorded. Any other wrong value is accepted, and `writeCapture` deals with it.
   */
  add(event: DeviceEvent): void {
    if (this.#end) return;
    if (event.seq <= this.#lastSeq) throw new Error(`Cannot record seq ${event.seq} after ${this.#lastSeq}.`);
    this.#events.push(event);
    if (Number.isSafeInteger(event.seq)) this.#lastSeq = event.seq;
    this.#latestMs = later(this.#latestMs, event.hostReceivedMs);
  }

  /** Works before and after stopping. */
  edit(details: Partial<CaptureDetails>): void {
    this.#details = { ...this.#details, ...details };
  }

  /** For a start that the cube confirmed or corrected just afterwards. */
  replaceStart(startState: CaptureCubeState | null): void {
    this.#start = { ...this.#start, startState };
  }

  /** From the start until `nowHostMs`, or until it stopped. */
  durationMs(nowHostMs: number): number {
    return (this.#end?.endedAtHostMs ?? later(this.#latestMs, nowHostMs)) - this.#start.startedAtHostMs;
  }

  /** Does nothing if already stopped. */
  stop(nowHostMs: number, endState: CaptureCubeState | null): void {
    this.#end ??= { endedAtHostMs: later(this.#latestMs, nowHostMs), endState };
  }

  /** The stopped recording. The events and their list are shared, not copied: do not change them. */
  capture(): CaptureFile {
    if (!this.#end) throw new Error("Stop the recording first.");
    const { app, startedAt, startedAtHostMs, device, startState } = this.#start;
    return {
      format: CAPTURE_FORMAT,
      version: CAPTURE_VERSION,
      app,
      clocks: { host: { unit: "ms", source: "performance.now" }, device: { unit: "ms", source: "cube" } },
      startedAt: startedAt.toISOString(),
      startedAtHostMs,
      endedAtHostMs: this.#end.endedAtHostMs,
      device,
      ...this.#details,
      startState,
      endState: this.#end.endState,
      events: this.#events,
    };
  }
}
