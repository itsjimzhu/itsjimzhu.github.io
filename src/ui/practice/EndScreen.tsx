import type { CompareView, EndView, PracticeActions, SavingView, SpeedView } from "../../app/practiceTypes";
import { Compared, Pause, Unsaved } from "./parts";
import { countWords, many, seconds, SIDES } from "./words";

interface EndScreenProps {
  end: EndView;
  mainId: string | null;
  /** What could not be done, such as making one the main one. */
  problem: string | null;
  saving: SavingView;
  actions: PracticeActions;
}

export function EndScreen({ end, mainId, problem, saving, actions }: EndScreenProps) {
  const { done, right, recallMs, executionMs, onePair, again, settling, round, asked } = end;
  if (end.speed) return <SpeedEnd end={end} speed={end.speed} mainId={mainId} problem={problem} saving={saving} actions={actions} />;
  const nothing = done === 0 && asked === 0 && countWords(end).length === 0;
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
          {round !== "free" && <RoundPart end={end} />}
          <dl className="lab-big">
            <div>
              <dt>Middle recall</dt>
              <dd>{recallMs === null ? "–" : seconds(recallMs)}</dd>
            </div>
            <div>
              <dt>Middle turning</dt>
              <dd>{executionMs === null ? "–" : seconds(executionMs)}</dd>
            </div>
          </dl>
          <p className="lab-small">
            {onePair ? "With one pair there is no recall to time. " : ""}Half were faster than this. Only right ones without a false start or help are timed.
          </p>
          {countWords(end).map((text) => (
            <p key={text}>{text}</p>
          ))}
          {again.length > 0 && (
            <>
              <h2>
                {round === "free" ? "To practise again" : round === "sort" ? "New to you" : "Missed or skipped on the way"}: {again.length}
              </h2>
              <p className="practice-list">{again.map(({ letters }) => letters).join("  ")}</p>
            </>
          )}
          {again.length === 0 && done > 0 && round !== "sort" && <p>No pair was missed.</p>}
        </section>
      </div>
      <footer className="lab-dock">
        <Unsaved saving={saving} actions={actions} />
        {round === "free" ? <FreeButtons end={end} actions={actions} /> : <RoundButtons end={end} actions={actions} />}
      </footer>
    </>
  );
}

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
          <dl className="lab-big">
            <div>
              <dt>Best</dt>
              <dd>{seconds(bestMs)}</dd>
            </div>
            <div>
              <dt>Average</dt>
              <dd>{seconds(averageMs)}</dd>
            </div>
          </dl>
          {usualPause && <Pause {...usualPause} title={`Longest pause, in ${usualPause.count} of the ${usualPause.of} timed`} />}
          {tries.length > 0 && <h2>All times</h2>}
          <ol className="practice-times">
            {tries.map(({ ms, right }, i) => (
              <li key={i}>{ms !== null ? seconds(ms) : right ? "✓ no time" : "✕ wrong"}</li>
            ))}
          </ol>
          <p className="lab-small">From the first turn to the last. A try with a false start has no time. A speed drill does not change when the pair comes back for review.</p>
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
      <Compared compare={compare} />
      {better && better.id !== mainId && (
        <>
          <button type="button" className="lab-primary" onClick={() => actions.makeMain(better.id)}>
            Make {SIDES[faster.side]} the main one
          </button>
          <p className="lab-small">The pair then starts again in review.</p>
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
          {usualPause && <Pause {...usualPause} title={`Longest pause, in ${usualPause.count} of ${usualPause.of}`} />}
        </div>
      ))}
      <p className="lab-small">
        Only right tries without a false start are timed. The average leaves out the best and the worst. A comparison does not change when the pair comes back for review.
      </p>
    </section>
  );
}

function roundTitle({ round, stopped, after }: EndView): string {
  if (round === "sort") return stopped ? "Sorting stopped" : "Sorting round done";
  if (stopped) return "Round stopped";
  return after && !after.next ? "Done for today" : "Round done";
}

function RoundPart({ end: { round, asked, known, again, after } }: { end: EndView }) {
  if (round === "sort") {
    return (
      <>
        {asked > 0 && <p className="practice-hold">You knew {known} of {asked}.</p>}
        {again.length > 0 && <p>Today teaches you the new ones, a few each day.</p>}
        {after && <p>{after.unsorted > 0 ? `Not asked yet: ${after.unsorted}. You can go on now or later.` : "Every pair was asked."}</p>}
      </>
    );
  }
  return (
    <>
      {asked > 0 && <p className="practice-hold">{known} of {asked} right at the first try.</p>}
      {after?.next && <p>Still to do today: {many(after.next.count, `${after.next.kind} pair`)}.</p>}
      {after && <p>Tomorrow: {after.tomorrow} to review.</p>}
    </>
  );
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
