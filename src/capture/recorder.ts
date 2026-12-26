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

/** One recording. Adding an event takes the same time however long it gets. */
export class Recorder {
  #start: RecordingStart;
  #details: CaptureDetails;
  #events: DeviceEvent[] = [];
  /** The highest host time seen: see Order in device/types.ts. */
  #latestMs: number;
  #end: { endedAtHostMs: number; endState: CaptureCubeState | null } | null = null;

  constructor(start: RecordingStart) {
    this.#start = start;
    this.#latestMs = start.startedAtHostMs;
    this.#details = { label: null, expectedAlgorithm: null, notes: null, ...start.details };
  }

  get eventCount(): number {
    return this.#events.length;
  }

  /** Ignored once stopped. Throws if the event is not from the device object being recorded. */
  add(event: DeviceEvent): void {
    if (this.#end) return;
    const last = this.#events.at(-1);
    if (last && event.seq <= last.seq) throw new Error(`Cannot record seq ${event.seq} after ${last.seq}.`);
    this.#events.push(event);
    this.#latestMs = Math.max(this.#latestMs, event.hostReceivedMs);
  }

  /** Works before and after stopping. */
  edit(details: Partial<CaptureDetails>): void {
    this.#details = { ...this.#details, ...details };
  }

  /** From the start until `nowHostMs`, or until it stopped. */
  durationMs(nowHostMs: number): number {
    return (this.#end?.endedAtHostMs ?? Math.max(this.#latestMs, nowHostMs)) - this.#start.startedAtHostMs;
  }

  /** Does nothing if already stopped. */
  stop(nowHostMs: number, endState: CaptureCubeState | null): void {
    this.#end ??= { endedAtHostMs: Math.max(this.#latestMs, nowHostMs), endState };
  }

  /** The stopped recording. The list of events is shared, not copied. */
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
