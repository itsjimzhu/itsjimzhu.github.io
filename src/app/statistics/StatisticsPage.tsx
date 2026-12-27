import { useEffect, useMemo, useState } from "react";
import { pairLetters, type Lettering } from "../../algs/lettering";
import { legalPairs } from "../../algs/pairs";
import { SOLVED_FACELETS } from "../../cube/facelets";
import { loadCube, parseFacelets, type KPuzzle } from "../../cube/state";
import { findPairs } from "../../solves/pairs";
import { listAlgorithms } from "../../storage/algorithms";
import { deleteSolve, listAttempts, listSessions, listSolves } from "../../storage/history";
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
import { hundredths, KIND_KEY, moveAsHeld } from "../solving/controller";
import type { OpenedSolve, PairsView, PieceKind, StatisticsView } from "../statisticsTypes";
import { pairNumbers, solvesView } from "./numbers";

interface Basics {
  cube: KPuzzle;
  settings: Settings;
  lettering: Lettering;
}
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
          statistics={{ solves: solvesOf, pairs }}
          problem={problem}
          opensWith={recall(KIND_KEY, SOLVE_KINDS, "edges")}
          openSolve={(id) => openedSolve(basics, solves.find((solve) => solve.id === id)!)}
          deleteSolve={(id) =>
            deleteSolve(db, id).then(
              () => setSolves((all) => all.filter((solve) => solve.id !== id)),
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

function openedSolve({ cube, lettering }: Basics, solve: SavedSolve): OpenedSolve {
  const { outcome, memoMs, solveMs, moves, moveMs, scramble, scrambleStart, startFacelets, settings } = solve;
  const start = parseFacelets(cube, startFacelets);
  const pairs = start.ok ? findPairs(cube, { start: start.state, turns: moves, moveMs }, { ...settings, lettering }) : [];
  return {
    outcome, memoMs: hundredths(memoMs), solveMs: hundredths(solveMs),
    // New algorithms are only offered right after a solve.
    pairs: pairs.map(({ letters, turningMs, gapMs }) => ({ letters, turningMs, gapMs, fresh: null })),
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
