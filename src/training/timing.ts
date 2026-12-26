/**
 * How long things took. Each figure uses one clock from start to end, never a mix, and
 * is null if that clock did not time both ends. See the note on clocks in device/types.ts.
 */
import type { MoveEvent } from "../device/types";

/**
 * - "device": the cube's clock.
 * - "host": when the app received the turns.
 * - "uncertain": either, but a turn was recovered later or has no time, the clock went
 *   back, or the two clocks disagree.
 */
export type Timing = "device" | "host" | "uncertain";

export interface MoveTimes {
  /** One for each turn, from the first that has a time. Null where there is none. Can go backwards. */
  moveMs: (number | null)[];
  /** For the other two. Null exactly when no turn has a time. */
  moveTiming: Timing | null;
  /** From the first turn to the last. */
  spanMs: number | null;
}

const span = (times: (number | null)[]): number | null => {
  const [first, last] = [times[0] ?? null, times.at(-1) ?? null];
  return first === null || last === null ? null : last - first;
};

export function timeMoves(moves: readonly MoveEvent[], toleranceMs: number): MoveTimes {
  const device = moves.map(({ deviceMs }) => deviceMs);
  const host = moves.map(({ hostMoveMs }) => hostMoveMs);
  const useHost = span(device) === null && (span(host) !== null || device.every((time) => time === null));
  const times = useHost ? host : device;
  const known = times.filter((time) => time !== null);
  if (known.length === 0) return { moveMs: times, moveTiming: null, spanMs: null };

  const [deviceSpan, hostSpan, chosenSpan] = [span(device), span(host), span(times)];
  const uncertain =
    host.includes(null) ||
    times.includes(null) ||
    known.some((time, i) => i > 0 && time < known[i - 1]) ||
    (deviceSpan !== null && hostSpan !== null && Math.abs(deviceSpan - hostSpan) > toleranceMs);
  return {
    moveMs: times.map((time) => (time === null ? null : time - known[0])),
    moveTiming: uncertain ? "uncertain" : useHost ? "host" : "device",
    spanMs: chosenSpan !== null && chosenSpan >= 0 ? chosenSpan : null,
  };
}

export interface FirstTurn {
  hostMoveMs: number | null;
  /** When the app got round to it, on the host's clock. */
  processedMs: number;
}

/** Only the host's clock knows when the prompt was shown, so recall is never "device". */
export function timeRecall(
  shownMs: number,
  first: FirstTurn | null,
  toleranceMs: number,
): { recallMs: number | null; recallTiming: Timing | null } {
  if (!first || first.hostMoveMs === null || first.hostMoveMs < shownMs) return { recallMs: null, recallTiming: null };
  const late = first.processedMs - first.hostMoveMs > toleranceMs;
  return { recallMs: first.hostMoveMs - shownMs, recallTiming: late ? "uncertain" : "host" };
}
