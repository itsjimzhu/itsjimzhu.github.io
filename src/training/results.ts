/** What a saved attempt says about how well he knows the pair. Pure. */
import type { Attempt, Session } from "../storage/types";

/**
 * A session of a speed drill. The algorithm is shown all the time and the pair is no surprise, so
 * it says nothing about his memory, right or wrong. Only there may one pair follow itself by choice.
 */
export const isSpeedDrill = ({ caseCount, trainer }: Pick<Session, "caseCount" | "trainer">) => caseCount === 1 && trainer.avoidRecent === 0;

type Result = Pick<Attempt, "outcome" | "hinted" | "recovered" | "recallMs" | "recallTiming" | "executionMs" | "moveTiming" | "leadIn">;

/** Done from memory. A recovered one counts. */
export const isRight = ({ outcome, hinted }: Pick<Attempt, "outcome" | "hinted">) => outcome === "correct" && !hinted;

/**
 * What one attempt says about his memory. Null: nothing, so the pair is asked again as if it
 * had not been. So a skip without a turn says nothing, but in a sorting round Skip means "don't
 * know": the session then saves it as `hinted`, and that is "again" here.
 */
export function verdictOf({ outcome, hinted, done }: Pick<Attempt, "outcome" | "hinted" | "done">): "again" | "right" | null {
  if (hinted) return "again";
  if (outcome === "correct") return "right";
  if (outcome === "incorrect" || outcome === "timeout") return "again";
  // Skipped: only if something wrong was turned first. Invalid: never.
  return outcome === "skipped" && done !== null ? "again" : null;
}

/** Times to compare with others. An undoing before the first turn makes the recall mean something else. */
export const recallOf = (a: Result): number | null =>
  isRight(a) && !a.recovered && a.leadIn.length === 0 && a.recallTiming !== "uncertain" ? a.recallMs : null;
export const executionOf = (a: Result): number | null =>
  isRight(a) && !a.recovered && a.moveTiming !== "uncertain" ? a.executionMs : null;

export function middle(numbers: readonly (number | null)[]): number | null {
  const sorted = numbers.filter((n) => n !== null).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}
