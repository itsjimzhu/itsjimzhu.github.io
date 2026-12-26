/**
 * Every setting of the trainer, with its default.
 *
 * The pause lengths are guesses until there are recordings of real practice with the
 * cube. They come from another trainer, and nothing here has been timed on a real cube:
 * - `restMs` must be longer than the gaps inside a false start, and shorter than the wait
 *   before starting again.
 * - `judgeMs` must be longer than the pauses inside an algorithm, or a correct attempt
 *   can be called another pair half-way.
 * - `judgeRepeatedMs` is longer because one case drilled again and again would run into
 *   that every time, if its algorithm passes through another pair.
 * - `lateMovesMs` must leave time for the regular check of the cube's state, a second after
 *   the last turn. On some cubes that is what brings back a turn that was lost.
 * - `lateMovesMs`, `confirmMs` and `clockToleranceMs` depend on the Bluetooth delays.
 */
import { isHold, type Hold } from "../algs/hold";
import { trainerProblem } from "../storage/trainer";
import type { TrainerSettings } from "../storage/types";

/** Each is described in storage/types.ts, because all but the hold are saved with a session as they are. */
export interface TrainingSettings extends TrainerSettings {
  /** How the cube is held. Pairs cannot be judged without it. */
  hold: Hold;
}

export const DEFAULT_SETTINGS: TrainingSettings = {
  // White on top and orange in front, confirmed by the owner. L is orange, because F is green.
  hold: { top: "U", front: "L" },
  restMs: 150,
  judgeMs: 500,
  judgeRepeatedMs: 1500,
  timeLimitMs: null,
  lateMovesMs: 2000,
  confirmMs: 1500,
  clockToleranceMs: 250,
  avoidRecent: 3,
  missedAfter: 4,
  besideInverse: false,
};

/** What is wrong with the settings, in plain English, or null. */
export function settingsProblem(settings: TrainingSettings): string | null {
  if (!isHold(settings.hold)) return "The top and front colours cannot be the same or opposite.";
  return trainerProblem(settings);
}

/** For the `trainer` of a saved session. The hold is among that session's other settings. */
export function trainerOf({ hold: _, ...trainer }: TrainingSettings): TrainerSettings {
  return trainer;
}
