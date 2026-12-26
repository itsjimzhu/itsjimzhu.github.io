/** What the trainer's settings may be. Shared with src/training/, so that whatever it accepts can be saved. */
import { MAX_MS, type TrainerSettings } from "./types";

/** What is wrong with them, in plain English, or null. */
export function trainerProblem(settings: TrainerSettings): string | null {
  const { restMs, judgeMs, judgeRepeatedMs, timeLimitMs, lateMovesMs, confirmMs, clockToleranceMs, avoidRecent, missedAfter } = settings;
  const lengths = [restMs, judgeMs, judgeRepeatedMs, lateMovesMs, confirmMs, clockToleranceMs, ...(timeLimitMs === null ? [] : [timeLimitMs])];
  if (!lengths.every((ms) => Number.isFinite(ms) && ms > 0 && ms <= MAX_MS)) return "Each length of time must be above 0, and at most a year.";
  if (judgeMs < restMs) return "The pause to judge cannot be shorter than the pause to remember.";
  if (judgeRepeatedMs < judgeMs) return "The pause to judge a repeated case cannot be shorter than the usual one.";
  if (![avoidRecent, missedAfter].every((n) => Number.isSafeInteger(n) && n >= 0)) return "Numbers of cases must be whole and not below 0.";
  return null;
}
