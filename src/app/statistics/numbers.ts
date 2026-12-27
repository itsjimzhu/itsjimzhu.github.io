/** The numbers of the statistics page, from what is saved. Pure. */
import type { SavedSolve, Session, Attempt } from "../../storage/types";
import { executionOf, isSpeedDrill, middle, recallOf, verdictOf } from "../../training/results";
import { DAY, RULES } from "../../training/schedule";
import { hundredths } from "../solving/controller";
import type { Average, PairStats, SolveRow, SolvesView, WeekView } from "../statisticsTypes";

/** How many of the last solves the line and the middle times are about. */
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

/** `solves` are of one kind, newest first. */
export function solvesView(solves: readonly SavedSolve[]): SolvesView {
  const rows = solves.map(({ id, startedAt, outcome, ...times }): SolveRow => {
    const [memoMs, solveMs] = [hundredths(times.memoMs), hundredths(times.solveMs)];
    return { id, startedAt, memoMs, solveMs, totalMs: outcome === "solved" && memoMs !== null && solveMs !== null ? memoMs + solveMs : null };
  });
  const totals = rows.map(({ totalMs }) => totalMs);
  const timed = totals.filter((ms) => ms !== null);
  const latest = rows.slice(0, LATEST_SOLVES);
  const solved = latest.filter(({ totalMs }) => totalMs !== null);
  return {
    rows,
    bestMs: timed.length ? Math.min(...timed) : null,
    averageOf5: averageOf(totals, 5),
    averageOf12: averageOf(totals, 12),
    latest: latest.map(({ totalMs }) => totalMs).reverse(),
    solved: solved.length,
    memoMs: middle(solved.map(({ memoMs }) => memoMs)),
    solveMs: middle(solved.map(({ solveMs }) => solveMs)),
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
