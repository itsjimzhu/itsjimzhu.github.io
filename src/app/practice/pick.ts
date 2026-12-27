/** Which pairs to train, from the saved algorithms and what happened before. Pure. */
import { pairLetters, type Lettering } from "../../algs/lettering";
import { legalPairs } from "../../algs/pairs";
import { byAge } from "../../storage/algorithms";
import { caseOf } from "../../storage/cases";
import type { Algorithm, Attempt, Session } from "../../storage/types";
import { inverseCase } from "../../training/cases";
import type { Choice, PairChip } from "../practiceTypes";

/** A pair that can be trained. */
export interface Candidate extends PairChip {
  /** The one to show: the main one, or the oldest if none is chosen. */
  algorithm: Algorithm;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Every pair of this buffer that has an algorithm, sorted by letters. */
export function candidatesFor(buffer: string, lettering: Lettering, algorithms: readonly Algorithm[]): Candidate[] {
  const best = new Map<string, Algorithm>();
  for (const algorithm of algorithms) {
    const old = best.get(algorithm.case);
    if (!old || algorithm.isMain || (!old.isMain && byAge(algorithm, old) < 0)) best.set(algorithm.case, algorithm);
  }
  return legalPairs(buffer)
    .flatMap((pair): Candidate[] => {
      const name = caseOf(pair);
      const algorithm = best.get(name);
      if (!algorithm) return [];
      const [firstLetter, secondLetter] = [lettering.letterOf(pair.first), lettering.letterOf(pair.second)];
      return [{ case: name, letters: pairLetters(lettering, pair), first: pair.first, firstLetter, secondLetter, algorithm }];
    })
    .sort((a, b) => compare(a.letters, b.letters));
}

/** What is known about a pair from earlier. */
export interface Past {
  everRight: boolean;
  lastAt: string;
  /** Of the last few judged attempts, how many were not right without help. */
  misses: number;
  /** The middle of recall and turning together, of the last few clean ones. Null if there is none. */
  timeMs: number | null;
}

type Result = Pick<Attempt, "outcome" | "hinted" | "recovered" | "recallMs" | "recallTiming" | "executionMs" | "moveTiming" | "leadIn">;

/** Done from memory. A recovered one counts. */
export const isRight = ({ outcome, hinted }: Pick<Attempt, "outcome" | "hinted">) => outcome === "correct" && !hinted;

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

/** How many of the latest attempts say how he does now. */
const LATEST = 3;
const LATEST_TIMES = 5;

/** By case. `attempts` are oldest first. Those with the simulated cube say nothing about him. */
export function pastOf(sessions: readonly Session[], attempts: readonly Attempt[]): Map<string, Past> {
  const from = new Map(sessions.map((session) => [session.id, session]));
  const byCase = new Map<string, Attempt[]>();
  for (const attempt of attempts) {
    if (attempt.outcome === "invalid" || from.get(attempt.sessionId)?.cube !== "bluetooth") continue;
    const known = byCase.get(attempt.case);
    if (known) known.push(attempt);
    else byCase.set(attempt.case, [attempt]);
  }
  return new Map(
    [...byCase].map(([name, all]) => {
      const times = all.flatMap((attempt) => {
        const [recall, execution] = [recallOf(attempt), executionOf(attempt)];
        // With one pair he knew what came next.
        return recall === null || execution === null || from.get(attempt.sessionId)!.caseCount < 2 ? [] : [recall + execution];
      });
      return [
        name,
        {
          everRight: all.some(isRight),
          lastAt: all[all.length - 1].promptedAt,
          misses: all.slice(-LATEST).filter((attempt) => !isRight(attempt)).length,
          timeMs: middle(times.slice(-LATEST_TIMES)),
        },
      ];
    }),
  );
}

/** Without a limit, "slowest" would be all of them. */
const MOST_SLOWEST = 20;

export interface Picked {
  chosen: Candidate[];
  matching: number;
}

/**
 * With a limit, those he has never got right come first, in the order of their letters, so
 * that a new list stays the same until he knows it. Then those he last did longest ago.
 */
export function pick(all: readonly Candidate[], past: ReadonlyMap<string, Past>, choice: Choice, besideInverse: boolean): Picked {
  const { which, kind } = choice;
  const [letters, picked] = [new Set(choice.letters[kind]), new Set(choice.picked[kind])];
  const misses = (c: Candidate) => past.get(c.case)?.misses ?? 0;
  const time = (c: Candidate) => past.get(c.case)?.timeMs ?? null;
  const knownAt = (c: Candidate) => (past.get(c.case)?.everRight ? past.get(c.case)!.lastAt : "");
  // Sorting keeps the order of the letters for equal ones.
  const matching = {
    all: () => [...all].sort((a, b) => compare(knownAt(a), knownAt(b))),
    letters: () => all.filter((c) => letters.has(c.first)).sort((a, b) => compare(knownAt(a), knownAt(b))),
    picked: () => all.filter((c) => picked.has(c.case)),
    missed: () => all.filter((c) => misses(c) > 0).sort((a, b) => misses(b) - misses(a)),
    slowest: () => all.filter((c) => time(c) !== null).sort((a, b) => time(b)! - time(a)!),
  }[which]();
  // What he picked by hand is exactly what he wants.
  const limit = which === "picked" ? Infinity : (choice.size ?? (which === "slowest" ? MOST_SLOWEST : Infinity));
  if (!besideInverse) return { chosen: matching.slice(0, limit), matching: matching.length };
  const byCase = new Map(all.map((c) => [c.case, c]));
  const chosen = new Set<Candidate>();
  for (const candidate of matching) {
    if (chosen.size >= limit) break;
    chosen.add(candidate);
    const inverse = byCase.get(inverseCase(candidate.case));
    if (inverse) chosen.add(inverse);
  }
  return { chosen: [...chosen], matching: matching.length };
}
