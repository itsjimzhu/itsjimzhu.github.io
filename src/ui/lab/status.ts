import type { LabState } from "../../app/types";
import type { SyncReason } from "../../device/types";

/** Shown with an icon and words as well as a colour. */
export type Tone = "good" | "busy" | "problem" | "idle";

export interface Status {
  tone: Tone;
  title: string;
  /** What to do next. */
  next: string;
}

/** The parts of `LabState` that decide the status, and nothing that changes often. */
export function statusInputs({ bluetoothSupported, connection, cube, replay, recording }: LabState) {
  return {
    supported: bluetoothSupported,
    kind: connection.kind,
    connection: connection.status,
    ended: connection.endReason,
    sync: cube.sync,
    reason: cube.syncReason,
    request: cube.request,
    canAsk: connection.info?.capabilities.commands.requestFacelets ?? false,
    awaited: cube.missedMoves ?? 0,
    replay: replay.status,
    recording: recording.status === "recording",
  };
}

export type StatusInputs = ReturnType<typeof statusInputs>;

/** Titles while out of sync. A reason that is not listed says just "Out of sync". */
const LOST_BECAUSE: Partial<Record<SyncReason, string>> = {
  // Also after the page was asleep, when nobody knows whether any were.
  "missing-moves": "Out of sync: moves may be missing",
  "snapshot-mismatch": "Out of sync: the cube disagrees",
  "invalid-facelets": "Out of sync: unreadable state",
};

/**
 * How long moves have been awaited: a moment, so that it is not worth saying, or so long
 * that waiting may never help. Gen2 cubes send a lost turn again only with the next one.
 */
export type Awaiting = "moment" | "soon" | "long";

/** `broke` means that a notice about a disagreement or a break is showing. */
export function describeStatus(s: StatusInputs, broke: boolean, awaiting: Awaiting = "soon"): Status {
  if (s.kind === "replay") return describeReplay(s);
  if (s.connection === "connecting") {
    return { tone: "busy", title: "Connecting", next: "Pick your cube if Chrome asks. Keep it close and turn a face to wake it." };
  }
  if (s.connection === "disconnected") return describeEnd(s);
  return describeSync(s, broke, awaiting);
}

function describeReplay({ replay }: StatusInputs): Status {
  if (replay === "playing") return { tone: "busy", title: "Playing a recording", next: "This is not a live cube." };
  if (replay === "finished") {
    return { tone: "idle", title: "Replay finished", next: "Tap Play again, or Leave to use a cube." };
  }
  return { tone: "idle", title: "Replay ready", next: "Tap Play." };
}

function describeEnd(s: StatusInputs): Status {
  const carryOn = s.recording ? " The recording is still running." : "";
  if (s.kind === "simulated" && s.recording) {
    // Any new cube, even a simulated one, would end the recording.
    return {
      tone: "problem",
      title: s.ended === "lost" ? "Connection lost" : "No cube connected",
      next: `Tap Stop recording and save it before you use another cube.${carryOn}`,
    };
  }
  if (!s.supported) {
    return {
      tone: "problem",
      title: "This browser cannot connect to a cube",
      next: "Open this page in Chrome on Android or Windows. Here you can use a simulated cube or load a recording.",
    };
  }
  if (s.ended === "lost" && s.kind === "simulated") {
    return { tone: "problem", title: "Connection lost", next: `Tap Connect cube, or start a new simulated cube.${carryOn}` };
  }
  if (s.ended === "lost") {
    return {
      tone: "problem",
      title: "Connection lost",
      next: `Keep the cube close, turn a face to wake it, then tap Connect cube.${carryOn}`,
    };
  }
  if (s.ended === "failed") {
    return {
      tone: "problem",
      title: "Could not connect",
      next: `Turn a face to wake the cube, close other cube apps, then tap Connect cube.${carryOn}`,
    };
  }
  if (s.ended === "cancelled") {
    return { tone: "idle", title: "Connecting cancelled", next: `Tap Connect cube to try again.${carryOn}` };
  }
  return { tone: "idle", title: "No cube connected", next: `Turn a face to wake your cube, then tap Connect cube.${carryOn}` };
}

function describeSync(s: StatusInputs, broke: boolean, awaiting: Awaiting): Status {
  if (s.request === "unanswered") {
    return {
      tone: "problem",
      title: "The cube is not answering",
      next: "Turn one face, then tap Check cube. If that fails, disconnect and connect again.",
    };
  }
  if (s.sync === "synced") {
    if (s.awaited > 0 && awaiting === "long") {
      return {
        tone: "problem",
        title: s.awaited === 1 ? "In sync, but a turn is missing" : `In sync, but ${s.awaited} turns are missing`,
        next: "The picture shows what the cube reported. You can carry on.",
      };
    }
    if (s.awaited > 0 && awaiting === "soon") return { tone: "busy", title: "In sync, moves still arriving", next: "Wait a moment before you start." };
    if (broke) return { tone: "problem", title: "In sync again", next: "The picture now shows what the cube reported." };
    return { tone: "good", title: "Connected and in sync", next: "Turn the cube. The picture should follow." };
  }
  if (!s.canAsk) {
    return {
      tone: "problem",
      title: s.sync === "lost" ? "Out of sync" : "Cube state not known",
      next: "This cube cannot be asked for its state. Moves are still logged. To try again, disconnect and connect.",
    };
  }
  const waiting = s.request === "waiting";
  if (s.sync === "unknown" && s.reason === "invalid-facelets") {
    return {
      tone: "problem",
      title: "The cube's state could not be read",
      next: waiting
        ? "Hold the cube still. Asking it again."
        : "Hold the cube still, then tap Check cube. If that keeps failing, disconnect and connect again.",
    };
  }
  if (s.sync === "unknown" || s.reason === "disconnected") {
    return {
      tone: "busy",
      title: s.sync === "unknown" ? "Connected, reading the cube" : "Connected again, reading the cube",
      next: waiting ? "Hold the cube still for a moment." : "Hold the cube still, then tap Check cube.",
    };
  }
  return {
    tone: "problem",
    title: (s.reason && LOST_BECAUSE[s.reason]) ?? "Out of sync",
    next: waiting ? "Stop turning. Asking the cube for its state." : "Stop turning, then tap Check cube.",
  };
}
