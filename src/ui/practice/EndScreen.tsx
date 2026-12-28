import type { CompareView, EndView, PracticeActions, SavingView, SpeedView } from "../../app/practiceTypes";
import { Compared, PairList, Pause, Times, Unsaved } from "./parts";
import { endPoints, many, seconds, SIDES } from "./words";

interface EndScreenProps {
  end: EndView;
  mainId: string | null;
  /** What could not be done, such as making one the main one. */
  problem: string | null;
  saving: SavingView;
  actions: PracticeActions;
}

export function EndScreen({ end, mainId, problem, saving, actions }: EndScreenProps) {
  const { done, right, recallMs, recallAverageMs, executionMs, executionAverageMs, onePair, again, skipped, settling, round } = end;
  if (end.speed) return <SpeedEnd end={end} speed={end.speed} mainId={mainId} problem={problem} saving={saving} actions={actions} />;
  const points = endPoints(end);
  const nothing = done === 0 && end.asked === 0 && skipped === 0 && end.notCounted === 0;
  return (
    <>
      <header className="lab-header" data-tone="good">
        <div className="lab-top">
          <div className="practice-heading">
            <h1>{nothing ? "Nothing done yet" : round === "free" ? `${right} of ${done} right` : roundTitle(end)}</h1>
            <p role="status">{settling ? "Checking the last one with the cube…" : saving.problem === null && !nothing ? "Everything is saved." : ""}</p>
          </div>
        </div>
      </header>
      <div className="lab-panels">
        <section className="lab-panel" aria-label="How it went">
          <Times columns={["Median", "Average"]} rows={[...(onePair ? [] : [["Recog", recallMs, recallAverageMs] as const]), ["Turning", executionMs, executionAverageMs]]} />
          {points.length > 0 && (
            <ul className="practice-points">
              {points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          )}
          {again.length > 0 && (
            <>
              <h2>
                {round === "sort" ? "New" : skipped > 0 ? "Missed/skipped" : "Missed"}: {again.length}
              </h2>
              <PairList pairs={again} />
            </>
          )}
        </section>
      </div>
      <footer className="lab-dock">
        <Unsaved saving={saving} actions={actions} />
        {round === "free" ? <FreeButtons end={end} actions={actions} /> : <RoundButtons end={end} actions={actions} />}
      </footer>
    </>
  );
}

const NO_REVIEW = "Not counted for review";
const pauseTitle = ({ count, of }: { count: number; of: number }) => `Longest pause (${count}/${of} tries)`;

function SpeedEnd({ end: { right, done, settling }, speed, mainId, problem, saving, actions }: EndScreenProps & { speed: SpeedView }) {
  const { letters, tries, bestMs, averageMs, usualPause, compare } = speed;
  return (
    <>
      <header className="lab-header" data-tone="good">
        <div className="practice-heading">
          <h1>{done === 0 ? "Nothing done yet" : `${letters}: ${right} of ${done} right`}</h1>
          <p role="status">{settling ? "Checking the last one with the cube…" : saving.problem === null && done > 0 ? "Everything is saved." : ""}</p>
        </div>
      </header>
      <div className="lab-panels">
        {compare ? <CompareEnd compare={compare} mainId={mainId} problem={problem} actions={actions} /> : <section className="lab-panel" aria-label="How it went">
          <Times columns={["Best", "Average"]} rows={[["Turning", bestMs, averageMs]]} />
          <ul className="practice-points">
            {usualPause && (
              <li>
                <Pause {...usualPause} title={pauseTitle(usualPause)} />
              </li>
            )}
            <li>{NO_REVIEW}</li>
          </ul>
          {tries.length > 0 && <h2>All times</h2>}
          <ol className="practice-times">
            {tries.map(({ ms, right }, i) => (
              <li key={i}>{ms !== null ? seconds(ms) : right ? "✓ no time" : "✕ wrong"}</li>
            ))}
          </ol>
        </section>}
      </div>
      <footer className="lab-dock">
        <Unsaved saving={saving} actions={actions} />
        <div className="lab-actions">
          <button key="choose" type="button" onClick={() => actions.toSetup()}>
            Choose pairs
          </button>
          <button key="same" type="button" className="lab-primary" onClick={() => actions.practiseAgain("same")}>
            {compare ? "Compare" : `Drill ${letters}`} again
          </button>
        </div>
      </footer>
    </>
  );
}

function CompareEnd({ compare, mainId, problem, actions }: { compare: CompareView; mainId: string | null; problem: string | null; actions: PracticeActions }) {
  const { sides, faster } = compare;
  const better = faster && sides[faster.side];
  return (
    <section className="lab-panel" aria-label="How it went">
      <Compared compare={compare} className="lab-times lab-lines" />
      {better && better.id !== mainId && (
        <>
          <button type="button" className="lab-primary" onClick={() => actions.makeMain(better.id)}>
            Make {SIDES[faster.side]} the main one
          </button>
          <p className="lab-small">! Restarts the pair's review</p>
        </>
      )}
      {problem && (
        <p className="lab-warn" role="alert">
          ! {problem}
        </p>
      )}
      {sides.map(({ id, text, usualPause }, i) => (
        <div key={id} className="practice-box">
          <p>
            <strong>{SIDES[i]}</strong>
            {id === mainId && " ★ Main"}
          </p>
          <p className="practice-hold">{text}</p>
          {usualPause && <Pause {...usualPause} title={pauseTitle(usualPause)} />}
        </div>
      ))}
      <ul className="practice-points">
        <li>{NO_REVIEW}</li>
      </ul>
    </section>
  );
}

function roundTitle({ round, stopped, after }: EndView): string {
  if (round === "sort") return stopped ? "Sorting stopped" : "Sorting round done";
  if (stopped) return "Round stopped";
  return after && !after.next ? "Done for today" : "Round done";
}

function RoundButtons({ end: { round, after }, actions }: { end: EndView; actions: PracticeActions }) {
  if (round === "sort") {
    return (
      <div className="lab-actions">
        <button key="on" type="button" disabled={!after?.unsorted} onClick={() => actions.startSorting()}>
          Go on sorting
        </button>
        <button key="today" type="button" className="lab-primary" onClick={() => actions.toSetup()}>
          Go to Today
        </button>
      </div>
    );
  }
  return (
    <>
      <div className="lab-actions">
        <button key="choose" type="button" onClick={() => actions.toSetup()}>
          Choose pairs
        </button>
        <button key="weakest" type="button" disabled={!after} onClick={() => actions.startWeakest()}>
          Go on with the weakest
        </button>
      </div>
      {after?.next && (
        <div className="lab-actions">
          <button key="on" type="button" className="lab-primary" onClick={() => actions.goOn()}>
            Go on: {many(after.next.count, `${after.next.kind} pair`)}
          </button>
        </div>
      )}
    </>
  );
}

function FreeButtons({ end: { again }, actions }: { end: EndView; actions: PracticeActions }) {
  return (
    <>
        <div className="lab-actions">
          <button key="choose" type="button" onClick={() => actions.toSetup()}>
            Choose pairs
          </button>
          <button key="same" type="button" className={again.length === 0 ? "lab-primary" : undefined} onClick={() => actions.practiseAgain("same")}>
            Same pairs again
          </button>
        </div>
        {again.length > 0 && (
          <div className="lab-actions">
            <button key="missed" type="button" className="lab-primary" onClick={() => actions.practiseAgain("missed")}>
              Practise {again.length === 1 ? again[0].letters : `these ${many(again.length, "pair")}`} again
            </button>
          </div>
        )}
    </>
  );
}
