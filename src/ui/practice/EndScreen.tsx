import type { EndView, PracticeActions, SavingView } from "../../app/practiceTypes";
import { HomeButton, Unsaved } from "./parts";
import { countWords, many, seconds } from "./words";

interface EndScreenProps {
  end: EndView;
  saving: SavingView;
  actions: PracticeActions;
  leave: () => void;
}

export function EndScreen({ end, saving, actions, leave }: EndScreenProps) {
  const { done, right, recallMs, executionMs, onePair, again, settling, round, asked } = end;
  const nothing = done === 0 && asked === 0 && countWords(end).length === 0;
  return (
    <>
      <header className="lab-header" data-tone="good">
        <div className="lab-top">
          <div className="practice-heading">
            <h1>{nothing ? "Nothing done yet" : round === "free" ? `${right} of ${done} right` : roundTitle(end)}</h1>
            <p role="status">{settling ? "Checking the last one with the cube…" : saving.problem === null && !nothing ? "Everything is saved." : ""}</p>
          </div>
          <HomeButton leave={leave} />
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
