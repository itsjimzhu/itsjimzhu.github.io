import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isRunning, type NewAlgorithm, type PairTime, type ResultView, type SolveKind, type SolvingController, type SolvingState } from "../../app/solvingTypes";
import type { Hold } from "../../algs/hold";
import type { LabController } from "../../app/types";
import { useDoubleTapGuard } from "../lab/taps";
import { useLab } from "../lab/useLab";
import { LiveCube } from "./LiveCube";
import { OrientationLine, Questions } from "./Orientation";
import { PressHint, usePress } from "./press";
import { CubeButton } from "./TimerScreens";
import "../lab/lab.css";
import "./timer.css";

const KINDS: readonly [SolveKind, string][] = [["edges", "Edges"], ["corners", "Corners"], ["full", "Full"]];

interface SolveScreensProps {
  solving: SolvingController;
  lab: LabController;
  /** Something is open over it. */
  blocked: boolean;
  onConnect: () => void;
}

/** The scramble, the clock, and how it went. */
export function SolveScreens({ solving, lab, blocked, onConnect }: SolveScreensProps) {
  const state = useSyncExternalStore(solving.subscribe, solving.getState);
  const { actions } = solving;
  const connected = useLab(lab, ({ connection }) => connection.status === "connected");
  const around = useRef<HTMLDivElement>(null);
  const guard = useDoubleTapGuard();
  const { phase, kind, hold, holdChosen, askLetters, askBuffers, result, problem } = state;
  const [changing, setChanging] = useState(false);
  const needsCube = !connected && phase !== "ended";
  const asking = changing || (!needsCube && hold !== null && (!holdChosen || askLetters || askBuffers));
  // Also while there is nothing to do, or Space would press the button that was used last.
  const { pressed, handlers } = usePress(around, blocked || needsCube || asking ? null : actions.press);
  const canPress = phase === "ready" || phase === "ended";
  return (
    <div className="lab timer-solving" ref={around} onClickCapture={guard} {...handlers}>
      <h1 className="lab-hidden">Solve</h1>
      {problem && (
        <p className="lab-warn" role="alert">
          ! {problem}
        </p>
      )}
      {asking && <Questions {...state} hold={hold!} changing={changing} save={actions.saveHold} onDone={() => setChanging(false)} />}
      {needsCube && !asking && <Connect lab={lab} hold={hold} onConnect={onConnect} onChange={() => setChanging(true)} />}
      {!needsCube && !asking && !isRunning(state) && (
        <div className="timer-kinds" role="group" aria-label="What to solve">
          {KINDS.map(([name, text]) => (
            <button key={name} type="button" aria-pressed={name === kind} onClick={() => actions.setKind(name)}>
              {text}
            </button>
          ))}
        </div>
      )}
      {!needsCube && !asking && (
        <main className={`timer-stage ${result ? "timer-result" : "timer-solve"}`} data-running={isRunning(state)} data-press={canPress || undefined} data-pressed={canPress && pressed}>
          {result ? <Result result={result} pressed={pressed} onSave={actions.saveNew} /> : <Solve state={state} lab={lab} pressed={pressed} giveUp={actions.giveUp} onChange={() => setChanging(true)} />}
        </main>
      )}
    </div>
  );
}

function Connect({ lab, hold, onConnect, onChange }: { lab: LabController; hold: Hold | null; onConnect: () => void; onChange: () => void }) {
  const supported = useLab(lab, ({ bluetoothSupported }) => bluetoothSupported);
  return (
    <main className="timer-stage timer-solve timer-connect">
      {supported ? <CubeButton lab={lab} onOpen={onConnect} className="lab-primary" /> : <p>! This browser cannot connect to a cube. Open this page in Chrome on Android or Windows.</p>}
      {hold && <OrientationLine label="Solving orientation" hold={hold} onChange={onChange} />}
    </main>
  );
}

function Solve({ state, lab, pressed, giveUp, onChange }: { state: SolvingState; lab: LabController; pressed: boolean; giveUp: () => void; onChange: () => void }) {
  const { phase, hold, turns, at, next, isFix, startedMs } = state;
  const running = isRunning(state);
  useEffect(() => {
    if (!running) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && giveUp();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [running, giveUp]);
  return (
    <>
      {!running && (
        <div className="timer-scramble">
          {hold && <OrientationLine label="Scramble with" hold={hold} onChange={onChange} />}
          <ol className="timer-turns" aria-label="Scramble">
            {turns.map((turn, i) => (
              <li key={i} data-done={i < at} aria-current={phase === "scrambling" && !isFix && i === at ? "step" : undefined}>
                {turn}
              </li>
            ))}
          </ol>
        </div>
      )}
      <LiveCube lab={lab} hold={hold} />
      <p className="timer-number" data-fix={phase === "scrambling" && isFix}>
        {running ? <Clock startedMs={startedMs!} /> : phase === "scrambling" ? next : <Time ms={0} />}
      </p>
      <div className="timer-under">
        {phase === "waiting" && <p className="timer-hint">One moment…</p>}
        {phase === "scrambling" && <p className={isFix ? "timer-fix" : "timer-hint"}>{isFix ? "! Wrong turn. Take it back." : "Next turn"}</p>}
        {phase === "ready" && <PressHint pressed={pressed} text="Tap or press space" />}
        {running && (
          <>
            <p className="timer-word" role="status">
              {phase === "memo" ? "Memo" : "Solve"}
            </p>
            <button type="button" className="timer-stop" onClick={giveUp}>
              Stop
            </button>
          </>
        )}
      </div>
    </>
  );
}

function Result({ result, pressed, onSave }: { result: ResultView; pressed: boolean; onSave: (index: number) => void }) {
  const { outcome, memoMs, solveMs, pairs, review } = result;
  return (
    <>
      <div className="timer-total">
        <p className="timer-number">{outcome === "solved" && memoMs !== null && solveMs !== null ? <Time ms={memoMs + solveMs} /> : outcome === "solved" ? "Solved" : "DNF"}</p>
        <p className="timer-word">
          Memo {timeText(memoMs)}, solve {timeText(solveMs)}
        </p>
        {outcome === "lost-track" && <p>! Some turns did not arrive, so the pairs are not known.</p>}
        {review && <ReviewPoints {...review} />}
        <PressHint pressed={pressed} text="Tap or press space: next scramble" />
      </div>
      {pairs.length > 0 && <Pairs pairs={pairs} onSave={onSave} />}
    </>
  );
}

/** After a DNF, such as "Mistakes: Pair 4: did IL instead of LI". */
export const ReviewPoints = ({ title, items }: NonNullable<ResultView["review"]>) => (
  <div className="timer-review">
    <p>{title}:</p>
    <ul>
      {items.map((item) => (
        <li key={item}>
          <Unbroken text={item} />
        </li>
      ))}
    </ul>
  </div>
);

/** Keeps a pair in sticker names, such as "UFL-DBR", on one line. */
const Unbroken = ({ text }: { text: string }) =>
  text.split(/(\w+-\w+)/).map((part, i) =>
    i % 2 ? (
      <span key={i} className="timer-pair">
        {part}
      </span>
    ) : (
      part
    ),
  );

export function Pairs({ pairs, onSave }: { pairs: readonly PairTime[]; onSave: (index: number) => void }) {
  return (
    <div className="timer-pairs">
      <table>
        <thead>
          <tr>
            <th>Pair</th>
            <th>Gap before</th>
            <th>Time</th>
          </tr>
        </thead>
        <tbody>
          {pairs.map(({ letters, name, number, section, gapMs, turningMs, fresh }, i) => (
            <Fragment key={i}>
              {section && (
                <tr className="timer-section">
                  <td colSpan={2}>{section.kind === "edge" ? "Edges" : "Corners"}</td>
                  <td>{timeText(section.ms)}</td>
                </tr>
              )}
              <tr>
                <td data-number={number ?? ""}>
                  <Unbroken text={name} />
                </td>
                <td>{timeText(gapMs)}</td>
                <td>{timeText(turningMs)}</td>
              </tr>
              {fresh && <New letters={letters!} turningMs={turningMs} fresh={fresh} onSave={() => onSave(i)} />}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Offers an algorithm that he has not saved for this pair. */
function New({ letters, turningMs, fresh: { text, status }, onSave }: { letters: string; turningMs: number | null; fresh: NewAlgorithm; onSave: () => void }) {
  return (
    <tr className="timer-new">
      <td colSpan={3}>
        <div>
          <p role="status">
            <b>{status === "saved" ? `✓ Saved for ${letters}` : `New for ${letters}`}</b>, {timeText(turningMs)}
            <span>{text ?? "One moment…"}</span>
          </p>
          {status !== "saved" && (
            <button type="button" aria-label={`Save for ${letters}`} disabled={!text || status === "saving"} onClick={onSave}>
              Save
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

/** Runs from the start of the memo, by the clock of the app. */
function Clock({ startedMs }: { startedMs: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      setNow(performance.now());
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return <Time ms={Math.max(0, now - startedMs)} />;
}

function Time({ ms }: { ms: number }) {
  const text = timeText(ms);
  return (
    <>
      {text.slice(0, -3)}
      <small>{text.slice(-3)}</small>
    </>
  );
}

/** 83450 becomes "1:23.45". */
export function timeText(ms: number | null): string {
  if (ms === null) return "–";
  const all = Math.round(ms / 10);
  const [minutes, rest] = [Math.floor(all / 6000), ((all % 6000) / 100).toFixed(2)];
  return minutes ? `${minutes}:${rest.padStart(5, "0")}` : rest;
}
