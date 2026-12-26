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
  const { done, right, recallMs, executionMs, onePair, again, settling } = end;
  const nothing = done === 0 && countWords(end).length === 0;
  return (
    <>
      <header className="lab-header" data-tone="good">
        <div className="lab-top">
          <div className="practice-heading">
            <h1>{nothing ? "Nothing done yet" : `${right} of ${done} right`}</h1>
            <p role="status">{settling ? "Checking the last one with the cube…" : saving.problem === null && !nothing ? "Everything is saved." : ""}</p>
          </div>
          <HomeButton leave={leave} />
        </div>
      </header>
      <div className="lab-panels">
        <section className="lab-panel" aria-label="How it went">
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
              <h2>To practise again: {again.length}</h2>
              <p className="practice-list">{again.map(({ letters }) => letters).join("  ")}</p>
            </>
          )}
          {again.length === 0 && done > 0 && <p>No pair was missed.</p>}
        </section>
      </div>
      <footer className="lab-dock">
        <Unsaved saving={saving} actions={actions} />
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
      </footer>
    </>
  );
}
