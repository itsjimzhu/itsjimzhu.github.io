import type { Hold } from "../../algs/hold";
import { turnAsHeld } from "../../algs/view";
import type { DeviceEvent } from "../../device/types";

/** 75000 becomes "1:15". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Clock values in seconds, to the millisecond. A time nobody reported stays unknown. */
export function formatClock(ms: number | null): string {
  return ms === null ? "none" : (ms / 1000).toFixed(3);
}

const ENDED = {
  requested: "Disconnected",
  lost: "Connection lost",
  cancelled: "Connecting cancelled",
  failed: "Connecting failed",
} as const;

const SOURCE = {
  device: "State sent by the cube",
  accumulated: "State worked out by software",
  unknown: "State, source not known",
} as const;

/** One line for the event log. A turn is named as it is in the hold. */
export function describeEvent(event: DeviceEvent, hold: Hold): string {
  switch (event.type) {
    case "connection":
      if (event.status === "disconnected") return event.reason ? ENDED[event.reason] : "Disconnected";
      return event.status === "connected" ? "Connected" : "Connecting";
    case "info":
      return "Cube details updated";
    case "move":
      return `Move ${turnAsHeld(event.move, hold)}${event.hostMoveMs === null ? " (recovered late)" : ""}`;
    case "facelets":
      return SOURCE[event.source];
    case "battery":
      return `Battery ${event.percent}%`;
    case "gyro":
      return "Gyro sample";
    case "error":
      return `Problem: ${event.message}`;
  }
}
