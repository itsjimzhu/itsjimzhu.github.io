/** Which pairs to train, from the saved algorithms and what happened before. Pure. */
import { pairLetters, type Lettering } from "../../algs/lettering";
import { legalPairs } from "../../algs/pairs";
import { byAge } from "../../storage/algorithms";
import { caseOf } from "../../storage/cases";
import type { Algorithm, Attempt, Session } from "../../storage/types";
import { inverseCase } from "../../training/cases";
import { executionOf, isRight, isSpeedDrill, middle, recallOf } from "../../training/results";
import type { Choice, PairChip } from "../practiceTypes";

export { executionOf, isRight, middle, recallOf };

/** A pair that can be trained. */
export interface Candidate extends PairChip {
  /** The one to show: the main one, or the oldest if none is chosen. */
  algorithm: Algorithm;
  /** Its id, only if it is the main one. */
  algorithmId: string | null;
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
      return [{ case: name, letters: pairLetters(lettering, pair), first: pair.first, firstLetter, secondLetter, algorithm, algorithmId: algorithm.isMain ? algorithm.id : null }];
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

/** How many of the latest attempts say how he does now. */
const LATEST = 3;
const LATEST_TIMES = 5;

/** By case. `attempts` are oldest first. Those with the simulated cube or in a speed drill say nothing. */
export function pastOf(sessions: readonly Session[], attempts: readonly Attempt[]): Map<string, Past> {
  const from = new Map(sessions.filter((session) => !isSpeedDrill(session)).map((session) => [session.id, session]));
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
 * `weakest` has the learned ones, weakest first. "today" is not chosen here.
 */
export function pick(all: readonly Candidate[], past: ReadonlyMap<string, Past>, choice: Choice, besideInverse: boolean, weakest: readonly Candidate[] = []): Picked {
  const { which, kind } = choice;
  const [letters, picked] = [new Set(choice.letters[kind]), new Set(choice.picked[kind])];
  const misses = (c: Candidate) => past.get(c.case)?.misses ?? 0;
  const time = (c: Candidate) => past.get(c.case)?.timeMs ?? null;
  const knownAt = (c: Candidate) => (past.get(c.case)?.everRight ? past.get(c.case)!.lastAt : "");
  // Sorting keeps the order of the letters for equal ones.
  const matching: readonly Candidate[] = {
    today: () => [],
    weakest: () => weakest,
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
