/** The numbers of the statistics page, from what is saved. Pure. */
import type { SavedSolve, Session, Attempt } from "../../storage/types";
import { executionOf, isSpeedDrill, middle, recallOf, verdictOf } from "../../training/results";
import { DAY, RULES } from "../../training/schedule";
import { hundredths } from "../solving/controller";
import type { Average, PairStats, SolvesView, Times, WeekView } from "../statisticsTypes";

/** How many of the last solves the line is about. */
const LATEST_SOLVES = 50;
/** How many of a pair's last tries and times say how he does now. */
const LATEST_TRIES = 10;

/** The way of the WCA: without the best and the worst. A DNF is the worst, so two make the average a DNF. `times` are newest first. */
export function averageOf(times: readonly (number | null)[], count: number): Average {
  if (times.length < count) return null;
  const counted = times.slice(0, count).map((ms) => ms ?? Infinity).sort((a, b) => a - b).slice(1, -1);
  const mean = counted.reduce((sum, ms) => sum + ms, 0) / counted.length;
  return mean === Infinity ? "DNF" : mean;
}

/** For each solve the average of those up to it. */
const averagesOf = (times: readonly (number | null)[], count: number) => times.map((_, i) => averageOf(times.slice(i, i + count), count));

/** `times` are newest first, null for a DNF. */
export function timesOf(times: readonly (number | null)[]): Times {
  return [times.map((ms) => ms ?? "DNF"), averagesOf(times, 5), averagesOf(times, 12)].map((all) => {
    const counted = all.filter((ms) => typeof ms === "number");
    return { best: counted.length ? Math.min(...counted) : all.includes("DNF") ? "DNF" : null, rolling: all[0] ?? null };
  });
}

/** `solves` are of one kind, newest first. */
export function solvesView(solves: readonly SavedSolve[]): SolvesView {
  const timed = solves.map(({ id, startedAt, outcome, ...times }) => {
    const [memoMs, solveMs] = [hundredths(times.memoMs), hundredths(times.solveMs)];
    return { id, startedAt, memoMs, solveMs, totalMs: outcome === "solved" && memoMs !== null && solveMs !== null ? memoMs + solveMs : null };
  });
  const totals = timed.map(({ totalMs }) => totalMs);
  const [fives, twelves] = [averagesOf(totals, 5), averagesOf(totals, 12)];
  return {
    rows: timed.map((row, i) => ({ ...row, averageOf5: fives[i], averageOf12: twelves[i] })),
    total: timesOf(totals),
    memo: timesOf(timed.map(({ totalMs, memoMs }) => (totalMs === null ? null : memoMs))),
    solve: timesOf(timed.map(({ totalMs, solveMs }) => (totalMs === null ? null : solveMs))),
    latest: totals.slice(0, LATEST_SOLVES).reverse(),
    solved: totals.filter((ms) => ms !== null).length,
  };
}

/**
 * The pairs of one buffer. `attempts` are oldest first. A speed drill counts only for turning
 * times, and the simulated cube for nothing. A first try is one after 8 hours without the pair, as in
 * the schedule.
 */
export function pairNumbers(sessions: readonly Session[], attempts: readonly Attempt[], buffer: string, nowMs: number): { weeks: [WeekView, WeekView]; pairs: Omit<PairStats, "letters">[] } {
  const from = new Map(sessions.filter(({ cube }) => cube === "bluetooth").map((session) => [session.id, { isDrill: isSpeedDrill(session), caseCount: session.caseCount }]));
  const byCase = new Map<string, { tries: boolean[]; recall: number[]; turning: number[]; known: boolean; lastAt: number }>();
  const weeks = [0, 1].map(() => ({ known: 0, firsts: 0, right: 0, recall: [] as number[], turning: [] as number[] }));
  for (const attempt of attempts) {
    const session = from.get(attempt.sessionId);
    if (!session || !attempt.case.startsWith(`${buffer}>`)) continue;
    let pair = byCase.get(attempt.case);
    if (!pair) byCase.set(attempt.case, (pair = { tries: [], recall: [], turning: [], known: false, lastAt: -Infinity }));
    const at = Date.parse(attempt.promptedAt);
    const week = weeks[Math.max(0, Math.floor((nowMs - at) / (7 * DAY)))];
    // In a drill the algorithm is always shown, so that says nothing.
    const turning = executionOf(session.isDrill ? { ...attempt, hinted: false } : attempt);
    if (turning !== null) {
      pair.turning.push(turning);
      week?.turning.push(turning);
    }
    const verdict = session.isDrill ? null : verdictOf(attempt);
    if (verdict === null) continue;
    const isRight = verdict === "right";
    pair.tries.push(isRight);
    if (week && at - pair.lastAt >= RULES.gapMs) {
      week.firsts++;
      if (isRight) week.right++;
    }
    pair.lastAt = at;
    if (isRight && !pair.known) {
      pair.known = true;
      weeks[0].known++;
      if (week !== weeks[0]) weeks[1].known++;
    }
    // With one pair he knew what came next.
    const recall = session.caseCount < 2 ? null : recallOf(attempt);
    if (recall !== null) {
      pair.recall.push(recall);
      week?.recall.push(recall);
    }
  }
  const viewOf = ({ recall, turning, ...counts }: (typeof weeks)[number]): WeekView => ({ ...counts, recallMs: middle(recall), turningMs: middle(turning) });
  return {
    weeks: [viewOf(weeks[0]), viewOf(weeks[1])],
    pairs: [...byCase].map(([name, { tries, recall, turning }]) => {
      const latest = tries.slice(-LATEST_TRIES);
      const [recallMs, turningMs] = [middle(recall.slice(-LATEST_TRIES)), middle(turning.slice(-LATEST_TRIES))];
      const timeMs = recallMs === null || turningMs === null ? null : recallMs + turningMs;
      return { case: name, tries: latest.length, right: latest.filter(Boolean).length, recallMs, turningMs, timeMs };
    }),
  };
}
