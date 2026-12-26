/**
 * Every setting of the trainer, with its default.
 *
 * The pause lengths are guesses until there are recordings of real practice with the
 * cube. They come from another trainer, and nothing here has been timed on a real cube:
 * - `restMs` must be longer than the gaps inside a false start, and shorter than the wait
 *   before starting again.
 * - `judgeMs` must be longer than the pauses inside an algorithm, or a correct attempt
 *   can be called another pair half-way.
 * - `lateMovesMs`, `confirmMs` and `clockToleranceMs` depend on the Bluetooth delays.
 */
import { isHold, type Hold } from "../algs/hold";
import type { ChooseSettings } from "./choose";

export interface TrainingSettings extends ChooseSettings {
  /** How the cube is held. Pairs cannot be judged without it. */
  hold: Hold;
  /** After this long without a turn, an attempt may also be judged from that state. */
  restMs: number;
  /** After this long without a turn, say what was done, or confirm a recovered attempt. */
  judgeMs: number;
  /** From the prompt. Null for no limit. */
  timeLimitMs: number | null;
  /** How long to wait for turns that the cube says it made but has not reported. */
  lateMovesMs: number;
  /** After stopping, how long to wait for the cube to confirm the last attempts. */
  confirmMs: number;
  /** Times are "uncertain" if the clocks, or the turn and its handling, differ by more. */
  clockToleranceMs: number;
}

export const DEFAULT_SETTINGS: TrainingSettings = {
  // White on top and green in front. The owner has not confirmed it.
  hold: { top: "U", front: "F" },
  restMs: 150,
  judgeMs: 500,
  timeLimitMs: null,
  lateMovesMs: 1000,
  confirmMs: 1500,
  clockToleranceMs: 250,
  avoidRecent: 3,
  missedAfter: 4,
  besideInverse: false,
};

/** What is wrong with the settings, in plain English, or null. */
export function settingsProblem(settings: TrainingSettings): string | null {
  const { hold, restMs, judgeMs, timeLimitMs, lateMovesMs, confirmMs, clockToleranceMs, avoidRecent, missedAfter } = settings;
  if (!isHold(hold)) return "The top and front colours cannot be the same or opposite.";
  const lengths = [restMs, judgeMs, lateMovesMs, confirmMs, clockToleranceMs, ...(timeLimitMs === null ? [] : [timeLimitMs])];
  if (!lengths.every((ms) => Number.isFinite(ms) && ms > 0)) return "Each length of time must be above 0.";
  if (judgeMs < restMs) return "The pause to judge cannot be shorter than the pause to remember.";
  if (![avoidRecent, missedAfter].every((n) => Number.isInteger(n) && n >= 0)) return "Numbers of cases must be whole and not below 0.";
  return null;
}
