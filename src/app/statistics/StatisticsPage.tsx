import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pairLetters, type Lettering } from "../../algs/lettering";
import { legalPairs } from "../../algs/pairs";
import { SOLVED_FACELETS } from "../../cube/facelets";
import { loadCube, parseFacelets, type KPuzzle } from "../../cube/state";
import { reviewSolve, type Review } from "../../solves/review";
import { listAlgorithms } from "../../storage/algorithms";
import { deleteSolves, listAttempts, listSessions, listSolves } from "../../storage/history";
import { readSettings } from "../../storage/settings";
import { SOLVE_KINDS, type Algorithm, type Attempt, type SavedSolve, type Session, type Settings } from "../../storage/types";
import { pairOfCase } from "../../training/cases";
import { scheduleOf, type Schedule } from "../../training/schedule";
import { weakestOf } from "../../training/today";
import { StatisticsScreens } from "../../ui/statistics/StatisticsScreens";
import { LibraryPage } from "../library/LibraryPage";
import type { DatabaseParts, PageExit } from "../page";
import { letteringOf } from "../practice/controller";
import { recall } from "../remembered";
import { hundredths, KIND_KEY, moveAsHeld, viewOf } from "../solving/controller";
import type { OpenedSolve, PairsView, PieceKind, Splits, StatisticsView } from "../statisticsTypes";
import { pairNumbers, solvesView, timesOf } from "./numbers";

interface Basics {
  cube: KPuzzle;
  settings: Settings;
  lettering: Lettering;
}
/** Null for one that the solve does not have. */
type SectionTimes = Record<PieceKind, number | null>;
/** How long it works on the splits before the screen gets its turn. */
const STEP_MS = 12;
interface Tries {
  sessions: Session[];
  attempts: Attempt[];
  algorithms: Algorithm[];
}

/** How his solves and his pairs go. It needs no cube. */
export function StatisticsPage(props: DatabaseParts & PageExit) {
  const { db, leave, leaveAnyway, goTo, beforeLeave } = props;
  const [basics, setBasics] = useState<Basics | null>(null);
  const [solves, setSolves] = useState<SavedSolve[]>([]);
  const [tries, setTries] = useState<Tries | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pair, setPair] = useState<{ case: string; kind: PieceKind } | null>(null);

  useEffect(() => {
    let left = false;
    async function read() {
      const [cube, saved, solves] = await Promise.all([loadCube(), readSettings(db), listSolves(db)]);
      if (left) return;
      setSolves(solves);
      setBasics({ cube, settings: saved.settings, lettering: letteringOf(saved) });
      // Only now, because there can be many tries, and reading them would hold up the solves.
      const [sessions, attempts, algorithms] = await Promise.all([listSessions(db), listAttempts(db), listAlgorithms(db)]);
      if (!left) setTries({ sessions, attempts, algorithms });
    }
    read().catch((error: Error) => left || setProblem(error.message));
    return () => void (left = true);
  }, [db]);

  const solvesOf = useMemo(() => Object.fromEntries(SOLVE_KINDS.map((kind) => [kind, solvesView(solves.filter((solve) => solve.kind === kind))])) as StatisticsView["solves"], [solves]);
  const known = useRef(new Map<string, SectionTimes>());
  const splits = useCallback(
    async (stop: AbortSignal): Promise<Splits | null> => {
      const full = solves.filter(({ kind }) => kind === "full");
      let from = -Infinity;
      for (const solve of full) {
        if (solve.outcome !== "solved" || known.current.has(solve.id)) continue;
        if (performance.now() - from > STEP_MS) {
          await new Promise((next) => setTimeout(next));
          from = performance.now();
        }
        if (stop.aborted) return null;
        known.current.set(solve.id, sectionTimes(reviewOf(basics!, solve)));
      }
      const timesIn = (kind: PieceKind) => timesOf(full.map(({ id }) => known.current.get(id)?.[kind] ?? null));
      return { edge: timesIn("edge"), corner: timesIn("corner") };
    },
    [basics, solves],
  );
  const pairs = useMemo(() => {
    if (!basics || !tries) return null;
    const nowMs = Date.now();
    // It takes long, so only once, and only when he asks for the weakest.
    let known: Schedule | null = null;
    const schedule = () => (known ??= scheduleOf(basics.cube, tries.sessions, tries.attempts, { algorithms: tries.algorithms, nowMs }));
    const viewOf = (buffer: string) => pairsView(basics.lettering, tries, buffer, nowMs, schedule);
    return { corner: viewOf(basics.settings.cornerBuffer), edge: viewOf(basics.settings.edgeBuffer) };
  }, [basics, tries]);

  if (!basics) {
    return (
      <main>
        <h1>Statistics</h1>
        <p role="status">{problem ? `! ${problem}` : "Loading…"}</p>
        <button type="button" onClick={leave}>
          Home
        </button>
      </main>
    );
  }
  return (
    <>
      {/* It stays in the page, so that it keeps its place while a pair is open. */}
      <div hidden={pair !== null}>
        <StatisticsScreens
          statistics={{ solves: solvesOf, splits, pairs }}
          problem={problem}
          opensWith={recall(KIND_KEY, SOLVE_KINDS, "edges")}
          openSolve={(id) => openedSolve(basics, solves.find((solve) => solve.id === id)!)}
          deleteSolves={(ids) =>
            deleteSolves(db, ids).then(
              () => setSolves((all) => all.filter(({ id }) => !ids.includes(id))),
              (error: Error) => setProblem(error.message),
            )
          }
          openPair={(name, kind) => setPair({ case: name, kind })}
          goTo={goTo}
          leaveAnyway={leaveAnyway}
          beforeLeave={beforeLeave}
        />
      </div>
      {pair && <LibraryPage {...props} only={{ ...pair, onBack: () => setPair(null) }} />}
    </>
  );
}

function reviewOf({ cube, lettering }: Basics, { kind, moves, moveMs, startFacelets, settings }: SavedSolve): Review {
  const start = parseFacelets(cube, startFacelets);
  return start.ok ? reviewSolve(cube, kind, { start: start.state, turns: moves, moveMs }, { ...settings, lettering }) : { parts: [], points: null };
}

function sectionTimes({ parts }: Review): SectionTimes {
  const times: SectionTimes = { edge: null, corner: null };
  for (const { section } of parts) if (section) times[section.kind] = (times[section.kind] ?? 0) + section.ms;
  return times;
}

function openedSolve(basics: Basics, solve: SavedSolve): OpenedSolve {
  const { outcome, memoMs, solveMs, scramble, scrambleStart, settings } = solve;
  return {
    outcome, memoMs: hundredths(memoMs), solveMs: hundredths(solveMs), ...viewOf(reviewOf(basics, solve)),
    scramble: scramble.map((move) => moveAsHeld(move, settings.hold)),
    fromSolved: scrambleStart === SOLVED_FACELETS,
  };
}

function pairsView(lettering: Lettering, { sessions, attempts, algorithms }: Tries, buffer: string, nowMs: number, schedule: () => Schedule): PairsView {
  const { weeks, pairs } = pairNumbers(sessions, attempts, buffer, nowMs);
  const rows = pairs.map((pair) => ({ ...pair, letters: pairLetters(lettering, pairOfCase(pair.case)) })).sort((a, b) => (a.letters < b.letters ? -1 : 1));
  const lists = {
    slowest: () => rows.filter(({ timeMs }) => timeMs !== null).sort((a, b) => b.timeMs! - a.timeMs!),
    missed: () => rows.filter(({ tries, right }) => right < tries).sort((a, b) => b.tries - b.right - (a.tries - a.right)),
    // As in practice: those most likely forgotten by now first.
    weakest: () => {
      const main = new Map(algorithms.filter(({ isMain }) => isMain).map((algorithm) => [algorithm.case, algorithm.id]));
      return weakestOf({ schedule: schedule(), pairs: rows.map((row) => ({ ...row, algorithmId: main.get(row.case) ?? null })), nowMs });
    },
  };
  return { all: legalPairs(buffer).length, weeks, tried: rows.length, list: (order) => lists[order]() };
}
