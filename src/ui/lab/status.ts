import type { LabState } from "../../app/types";

/** Shown with an icon and words as well as a colour. */
export type Tone = "good" | "busy" | "problem" | "idle";

export interface Status {
  tone: Tone;
  title: string;
  /** What to do next. */
  next: string;
}

/** The parts of `LabState` that decide the status, and nothing that changes often. */
export function statusInputs(state: LabState) {
  const { connection, cube, replay, recording } = state;
  return {
    kind: connection.kind,
    connection: connection.status,
    ended: connection.status === "disconnected" ? endReason(state) : null,
    sync: cube.sync,
    reason: cube.syncReason,
    request: cube.request,
    canAsk: connection.info?.capabilities.commands.requestFacelets ?? false,
    awaitingMoves: (cube.missedMoves ?? 0) > 0,
    replay: replay.status,
    recording: recording.status === "recording",
  };
}

export type StatusInputs = ReturnType<typeof statusInputs>;

/** `LabConnection` does not say why a connection ended, but the log does. */
function endReason({ log }: LabState) {
  for (let i = log.events.length - 1; i >= 0; i--) {
    const event = log.events[i];
    if (event.type === "connection") return event.reason;
  }
  return null;
}

export function describeStatus(s: StatusInputs): Status {
  if (s.kind === "replay") return describeReplay(s);
  if (s.connection === "connecting") {
    return { tone: "busy", title: "Connecting", next: "Pick your cube if Chrome asks. Keep it close and turn a face to wake it." };
  }
  if (s.connection === "disconnected") return describeEnd(s);
  return describeSync(s);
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

function describeSync(s: StatusInputs): Status {
  if (s.request === "unanswered") {
    return {
      tone: "problem",
      title: "The cube is not answering",
      next: "Turn one face, then tap Check cube. If that fails, disconnect and connect again.",
    };
  }
  if (s.sync === "synced") {
    if (s.awaitingMoves) return { tone: "busy", title: "In sync, moves still arriving", next: "Wait a moment before you start." };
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
  if (s.sync === "unknown" || s.reason === "disconnected") {
    return {
      tone: "busy",
      title: s.sync === "unknown" ? "Connected, reading the cube" : "Connected again, reading the cube",
      next: waiting ? "Hold the cube still for a moment." : "Hold the cube still, then tap Check cube.",
    };
  }
  const why = {
    "missing-moves": "Out of sync: moves were missed",
    "snapshot-mismatch": "Out of sync: the cube disagrees",
    "invalid-facelets": "Out of sync: unreadable state",
    snapshot: "Out of sync",
    connected: "Out of sync",
  };
  return {
    tone: "problem",
    title: s.reason ? why[s.reason] : "Out of sync",
    next: waiting ? "Stop turning. Asking the cube for its state." : "Stop turning, then tap Check cube.",
  };
}
