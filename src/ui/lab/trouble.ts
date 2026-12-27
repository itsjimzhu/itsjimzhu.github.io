import { useCallback, useEffect, useState } from "react";
import type { LabController, LabState } from "../../app/types";
import { shallowEqual } from "./useLab";

/**
 * Remembers that the cube disagreed or tracking broke. `LabCube` shows only the latest
 * result, so once the app adopts the cube's state it looks as if nothing happened.
 *
 * The notice in the header stays until it is closed, a recording starts, or another
 * cube or replay is used. It cannot be closed during a recording. What happened during
 * a recording stays with that recording on the Record screen.
 */
export type Cause = "reconnected" | "missed" | "disagreed";

/** The most important one is shown. */
const WEIGHT: Record<Cause, number> = { reconnected: 1, missed: 2, disagreed: 3 };

export const CAUSE_TEXT: Record<Cause, string> = {
  disagreed: "The cube disagreed with the app",
  missed: "Tracking broke, so moves may be missing",
  reconnected: "The cube reconnected, so moves may be missing",
};

interface Memory {
  kind: LabState["connection"]["kind"];
  count: number;
  reason: LabState["cube"]["syncReason"];
  report: LabState["cube"]["lastReport"];
  disagrees: boolean;
  recording: boolean;
  /** The count when the notice was last closed. */
  closed: number;
  cause: Cause | null;
  recordingCause: Cause | null;
}

const NOTHING: Memory = {
  kind: null,
  count: 0,
  reason: null,
  report: null,
  disagrees: false,
  recording: false,
  closed: 0,
  cause: null,
  recordingCause: null,
};

function worst(a: Cause | null, b: Cause): Cause {
  return a && WEIGHT[a] > WEIGHT[b] ? a : b;
}

/** Returns the same object if nothing changed, so gyro samples cost no rendering. */
export function remember(old: Memory, { connection, cube, recording }: LabState): Memory {
  const count = cube.discontinuities;
  const running = recording.status === "recording";
  // For one device object the count never goes down, and a report never goes away.
  const another = connection.kind !== old.kind || count < old.count || (old.report !== null && cube.lastReport === null);
  const from = another ? { ...NOTHING, recordingCause: old.recordingCause } : { ...old };
  if (running && !old.recording) {
    from.closed = from.count = count - recording.discontinuities;
    from.cause = from.recordingCause = null;
  }
  const disagrees = cube.syncReason === "snapshot-mismatch" || cube.lastReportMatched === false;
  let { cause, recordingCause } = from;
  const disagreed = disagrees && (!from.disagrees || cube.lastReport !== from.report);
  if (disagreed || count > from.count) {
    const why = disagreed ? "disagreed" : from.reason === "disconnected" ? "reconnected" : "missed";
    cause = worst(cause, why);
    if (running) recordingCause = worst(recordingCause, why);
  }
  const next: Memory = {
    kind: connection.kind,
    count,
    reason: cube.syncReason,
    report: cube.lastReport,
    disagrees,
    recording: running,
    closed: from.closed,
    cause,
    recordingCause,
  };
  return shallowEqual(old, next) ? old : next;
}

/** Outlives the screen, because the cube does. Or a closed notice would be back on returning. */
const kept = new WeakMap<LabController, Memory>();

export function useTrouble(lab: LabController) {
  const [memory, setMemory] = useState(() => remember(kept.get(lab) ?? NOTHING, lab.getState()));
  useEffect(() => void kept.set(lab, memory), [lab, memory]);
  useEffect(() => {
    // Every update is looked at, even those that are never drawn.
    const update = () => {
      const state = lab.getState();
      setMemory((old) => remember(old, state));
    };
    update();
    return lab.subscribe(update);
  }, [lab]);
  const close = useCallback(() => setMemory((old) => ({ ...old, closed: old.count, cause: null })), []);
  return { cause: memory.cause, breaks: memory.count - memory.closed, recordingCause: memory.recordingCause, close };
}
