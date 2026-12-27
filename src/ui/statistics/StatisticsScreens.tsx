import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Average, OpenedSolve, PairOrder, PairsView, PieceKind, SolveKind, SolveRow, SolvesView, StatisticsView, WeekView } from "../../app/statisticsTypes";
import { useDoubleTapGuard } from "../lab/taps";
import { LeavingProvider, useBack, useGoHome, type LibraryExit } from "../library/leaving";
import { Choices, KIND_TEXT, many, Question, Screen, Title } from "../library/parts";
import { HomeButton } from "../practice/parts";
import { seconds } from "../practice/words";
import { Pairs, Unbroken, timeText } from "../timer/SolveScreens";
import "../lab/lab.css";
import "./statistics.css";

const PARTS = { solves: "Solves", pairs: "Pairs" } as const;
type Part = keyof typeof PARTS;
const SOLVE_KIND_TEXT: Record<SolveKind, string> = { edges: "Edges", corners: "Corners", full: "Full" };
const ORDERS: Record<PairOrder, string> = { slowest: "Slowest", missed: "Most missed", weakest: "Weakest" };
const ORDER_WORDS: Record<PairOrder, string> = {
  slowest: "The longest middle time first: recall and turning together.",
  missed: "The most misses in the last 10 tries first.",
  weakest: "Known pairs, the one you most likely forgot by now first.",
};

const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const when = (iso: string) => WHEN.format(new Date(iso));
const totalText = (ms: Average) => (ms === "DNF" ? ms : timeText(ms));
const share = (some: number, all: number) => (all === 0 ? "–" : `${Math.round((100 * some) / all)}%`);

interface StatisticsScreensProps extends LibraryExit {
  statistics: StatisticsView;
  /** In plain English. */
  problem: string | null;
  /** The solves to begin with. */
  opensWith: SolveKind;
  openSolve: (id: string) => OpenedSolve;
  deleteSolve: (id: string) => Promise<void>;
  openPair: (name: string, kind: PieceKind) => void;
  goTo: (page: "solve" | "practice") => void;
}

/** His solves and his pairs. It fills the height of the screen, with what is tapped often at the bottom. */
export function StatisticsScreens({ leaveAnyway, beforeLeave, ...props }: StatisticsScreensProps) {
  return (
    <LeavingProvider leaveAnyway={leaveAnyway} beforeLeave={beforeLeave} active>
      <Parts {...props} />
    </LeavingProvider>
  );
}

function Parts({ statistics, problem, opensWith, openSolve, deleteSolve, openPair, goTo }: Omit<StatisticsScreensProps, keyof LibraryExit>) {
  const goHome = useGoHome();
  const guard = useDoubleTapGuard();
  const [part, setPart] = useState<Part>("solves");
  const [solveKind, setSolveKind] = useState(opensWith);
  const [pairKind, setPairKind] = useState<PieceKind>("corner");
  const [order, setOrder] = useState<PairOrder>("slowest");
  const [open, setOpen] = useState<SolveRow | null>(null);
  const tabs = (
    <nav className="lab-tabs" aria-label="Sections">
      {Object.entries(PARTS).map(([name, text]) => (
        <button key={name} type="button" aria-current={name === part ? "page" : undefined} onClick={() => setPart(name as Part)}>
          {text}
        </button>
      ))}
    </nav>
  );
  const solves = statistics.solves[solveKind];
  const pairs = statistics.pairs?.[pairKind];
  return (
    <div className="lab statistics" onClickCapture={guard}>
      <div className="lab-screen">
        <header className="lab-header">
          <div className="lab-top">
            <h1>Statistics</h1>
            <HomeButton leave={goHome} />
          </div>
        </header>
        <Screen
          hidden={part !== "solves" || open !== null}
          panel={
            <section key={solveKind} className="lab-panel" aria-label={`${SOLVE_KIND_TEXT[solveKind]}, solves`}>
              {problem && <p className="lab-warn" role="alert">! {problem}</p>}
              {solves.rows.length > 0 ? (
                <Solves solves={solves} onOpen={setOpen} />
              ) : (
                <Empty button="Go to the timer" onGo={() => goTo("solve")}>
                  No solves of this kind yet. On the timer page, connect your cube, choose {SOLVE_KIND_TEXT[solveKind]} and follow the scramble. Every solve is then listed here.
                </Empty>
              )}
            </section>
          }
          dock={
            <>
              <Choices label="Which solves" options={SOLVE_KIND_TEXT} value={solveKind} onChoose={setSolveKind} />
              {tabs}
            </>
          }
        />
        <Screen
          hidden={part !== "pairs"}
          panel={
            <section key={pairKind} className="lab-panel" aria-label={`${KIND_TEXT[pairKind]}, pairs`}>
              {problem && <p className="lab-warn" role="alert">! {problem}</p>}
              {!pairs && !problem && <p role="status">Loading your pairs…</p>}
              {part === "pairs" && pairs && pairs.tried > 0 && <PairsPart pairs={pairs} order={order} onOrder={setOrder} kind={pairKind} onOpen={openPair} />}
              {pairs?.tried === 0 && (
                <Empty button="Go to alg training" onGo={() => goTo("practice")}>
                  No tries with {KIND_TEXT[pairKind].toLowerCase()} yet. Do a round of alg training with your cube. Every pair you try is then listed here.
                </Empty>
              )}
            </section>
          }
          dock={
            <>
              <Choices label="Corners or edges" options={KIND_TEXT} value={pairKind} onChoose={setPairKind} />
              {tabs}
            </>
          }
        />
        {open && <Solve key={open.id} row={open} kind={solveKind} openSolve={openSolve} onDelete={() => void deleteSolve(open.id).then(() => setOpen(null))} onBack={() => setOpen(null)} />}
      </div>
    </div>
  );
}

function Empty({ children, button, onGo }: { children: ReactNode; button: string; onGo: () => void }) {
  return (
    <>
      <p>{children}</p>
      <button type="button" className="lab-primary" onClick={onGo}>
        {button}
      </button>
    </>
  );
}

function Numbers({ of }: { of: readonly (readonly [name: string, value: string])[] }) {
  return (
    <dl className="lab-big">
      {of.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const Solves = memo(function Solves({ solves, onOpen }: { solves: SolvesView; onOpen: (row: SolveRow) => void }) {
  const { rows, bestMs, averageOf5, averageOf12, latest, solved, memoMs, solveMs } = solves;
  return (
    <>
      <Numbers
        of={[
          ["Best", timeText(bestMs)], ["Average of 5", totalText(averageOf5)], ["Average of 12", totalText(averageOf12)],
          ["Solved", share(solved, latest.length)], ["Middle memo", timeText(memoMs)], ["Middle solve", timeText(solveMs)],
        ]}
      />
      <p className="lab-small">
        Best is of all {many(rows.length, "solve")}. The averages are of the last ones, without the best and the worst. The second row is about the last {latest.length}: half of the solved ones were faster than the middle.
      </p>
      <Line times={latest} />
      <h2>{many(rows.length, "solve")}</h2>
      <ul className="statistics-rows">
        {rows.map((row) => (
          <li key={row.id}>
            <button type="button" onClick={() => onOpen(row)}>
              <strong>{totalText(row.totalMs ?? "DNF")}</strong>
              <span>
                Memo {timeText(row.memoMs)}, solve {timeText(row.solveMs)}
                <small>{when(row.startedAt)}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
});

/** The last solves from left to right. Higher is slower. */
function Line({ times }: { times: SolvesView["latest"] }) {
  const solved = times.filter((ms) => ms !== null);
  if (solved.length < 2) return null;
  const [low, high] = [Math.min(...solved), Math.max(...solved)];
  const x = (i: number) => 8 + (i * 384) / (times.length - 1);
  const y = (ms: number) => 112 - ((ms - low) / (high - low || 1)) * 84;
  const points = times.flatMap((ms, i) => (ms === null ? [] : [[x(i), y(ms)]]));
  return (
    <figure className="statistics-line">
      <svg viewBox="0 0 400 150" role="img" aria-label={`Times of the last ${times.length} solves, from ${timeText(low)} to ${timeText(high)}`}>
        <line x1="0" x2="400" y1="28" y2="28" />
        <line x1="0" x2="400" y1="112" y2="112" />
        <text x="0" y="20">{timeText(high)}</text>
        <text x="0" y="130">{timeText(low)}</text>
        <polyline points={points.map((point) => point.join()).join(" ")} />
        {points.map(([cx, cy]) => <circle key={cx} cx={cx} cy={cy} r="3" />)}
        {times.map((ms, i) => ms === null && <path key={i} d={`M${x(i) - 4} 138l8 8m0 -8l-8 8`} />)}
      </svg>
      <figcaption className="lab-small">The last {times.length} solves, the newest on the right. Lower is faster.{solved.length < times.length && " × is a DNF."}</figcaption>
    </figure>
  );
}

interface SolveProps {
  row: SolveRow;
  kind: SolveKind;
  openSolve: (id: string) => OpenedSolve;
  onDelete: () => void;
  onBack: () => void;
}

/** One solve, with what its result screen said. */
function Solve({ row, kind, openSolve, onDelete, onBack }: SolveProps) {
  const [{ outcome, memoMs, solveMs, pairs, review, scramble, fromSolved }] = useState(() => openSolve(row.id));
  const [deleting, setDeleting] = useState(false);
  useBack(onBack);
  useBack(deleting ? () => setDeleting(false) : null);
  return (
    <Screen
      panel={
        <section className="lab-panel" aria-label="Solve">
          <Title>
            {SOLVE_KIND_TEXT[kind]}, {when(row.startedAt)}
          </Title>
          <p className="statistics-total">{totalText(row.totalMs ?? "DNF")}</p>
          <p>
            Memo {timeText(memoMs)}, solve {timeText(solveMs)}
          </p>
          {outcome === "lost-track" && <p>! Some turns did not arrive, so the pairs are not known.</p>}
          {review && (
            <p className="timer-review">
              <Unbroken text={review} />
            </p>
          )}
          <h3>Scramble</h3>
          <p className="statistics-scramble">{scramble.join(" ")}</p>
          {!fromSolved && <p className="lab-small">The cube was not solved before this scramble, so from a solved cube it leads to something else.</p>}
          {pairs.length > 0 && <Pairs pairs={pairs} onSave={() => {}} />}
        </section>
      }
      dock={
        deleting ? (
          <Question
            id="statistics-delete"
            title="Delete this solve?"
            answers={
              <>
                <button key="yes" type="button" className="lab-warning" onClick={onDelete}>
                  Yes, delete
                </button>
                <button key="no" type="button" autoFocus onClick={() => setDeleting(false)}>
                  Keep it
                </button>
              </>
            }
          >
            This cannot be undone.
          </Question>
        ) : (
          <div className="lab-actions">
            <button key="back" type="button" onClick={onBack}>
              Back to the list
            </button>
            <button key="delete" type="button" onClick={() => setDeleting(true)}>
              Delete
            </button>
          </div>
        )
      }
    />
  );
}

interface PairsPartProps {
  pairs: PairsView;
  order: PairOrder;
  onOrder: (order: PairOrder) => void;
  kind: PieceKind;
  onOpen: (name: string, kind: PieceKind) => void;
}

function PairsPart({ pairs, order, onOrder, kind, onOpen }: PairsPartProps) {
  // "Weakest" can take seconds the first time, so it starts only once "One moment…" is on the screen.
  const [waited, setWaited] = useState(false);
  const isWorking = order === "weakest" && !waited;
  useEffect(() => {
    if (!isWorking) return;
    const frame = requestAnimationFrame(() => setTimeout(() => setWaited(true)));
    return () => cancelAnimationFrame(frame);
  }, [isWorking]);
  const rows = useMemo(() => (isWorking ? [] : pairs.list(order)), [pairs, order, isWorking]);
  const lines: [string, (week: WeekView) => string][] = [
    [`Known, of ${pairs.all}`, ({ known }) => String(known)],
    ["Right at the first try", ({ right, firsts }) => share(right, firsts)],
    ["Middle recall", ({ recallMs }) => seconds(recallMs)],
    ["Middle turning", ({ turningMs }) => seconds(turningMs)],
  ];
  return (
    <>
      <div className="timer-pairs statistics-weeks">
        <table>
          <thead>
            <tr>
              <th />
              <th>Last 7 days</th>
              <th>7 days before</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(([name, text]) => (
              <tr key={name}>
                <td>{name}</td>
                {pairs.weeks.map((week, i) => (
                  <td key={i}>{text(week)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="lab-small">Known: right from memory at least once. First try: after 8 hours without that pair. Speed drills count only for turning.</p>
      <Choices label="Order" options={ORDERS} value={order} onChoose={onOrder} />
      <p className="lab-small">{ORDER_WORDS[order]} Each pair shows its last 10 tries.</p>
      {isWorking && <p role="status">One moment…</p>}
      {!isWorking && rows.length === 0 && <p>No pairs here.</p>}
      <ul className="statistics-rows">
        {rows.map(({ case: name, letters, tries, right, recallMs, turningMs, timeMs }) => (
          <li key={name}>
            <button type="button" onClick={() => onOpen(name, kind)}>
              <strong>{letters}</strong>
              <span>
                {seconds(timeMs)}, {tries === 0 ? "only drilled" : `${share(right, tries)} right`}
                <small>
                  Recall {seconds(recallMs)}, turning {seconds(turningMs)}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
