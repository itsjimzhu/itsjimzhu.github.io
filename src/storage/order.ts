/** The order of attempts. Apart from history.ts, so that src/training/ can use it without the database. */
import type { Attempt } from "./types";

/**
 * Oldest first. Two prompts can have the same time, for example after the clock was corrected.
 * Then those of one session stay together, in the order in which they were asked.
 */
export function oldestFirst(a: Attempt, b: Attempt): number {
  if (a.promptedAt !== b.promptedAt) return a.promptedAt < b.promptedAt ? -1 : 1;
  if (a.sessionId !== b.sessionId) return a.sessionId < b.sessionId ? -1 : 1;
  return a.number - b.number;
}
