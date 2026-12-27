import type { DrillView, PracticeActions, SavingView, Trouble } from "../../app/practiceTypes";
import type { LabController } from "../../app/types";
import { CubeConnection } from "../lab/CubeConnection";
import { Unsaved } from "./parts";
import { aboutWords, feedbackWords, holdWords, many } from "./words";

interface DrillScreenProps {
  drill: DrillView;
  /** What could not be done, such as saving the hold. */
  problem: string | null;
  saving: SavingView;
  actions: PracticeActions;
  lab: LabController;
}

/** These need something done to the cube, so they show its status and buttons. */
const WITH_CUBE: readonly (Trouble | null)[] = ["disconnected", "not-answering", "unnumbered"];

const WAITING: Partial<Record<Trouble, string>> = {
  returning: "Welcome back. Checking the cube…",
  sync: "Hold the cube still. Checking it…",
};

/**
 * The pair, as large as the screen allows, and little else. Every part keeps its place and
 * size whatever it says, so that nothing moves when feedback appears.
 */
export function DrillScreen({ drill, problem, saving, actions, lab }: DrillScreenProps) {
  const { phase, trouble, prompt, hold } = drill;
  if (phase === "paused") return <Paused drill={drill} problem={problem} saving={saving} actions={actions} />;
  const blocked = WITH_CUBE.includes(trouble);
  return (
    <>
      <Last drill={drill} />
      {blocked ? (
        <div className="practice-trouble">
          {trouble === "unnumbered" && (
            <p className="lab-warn">! This cube does not number its turns, so the app cannot tell if one was lost. Practice needs a cube that does.</p>
          )}
          <p>{trouble === "unnumbered" ? "Disconnect it, then connect another one." : "Practice goes on by itself once the cube is back."}</p>
          <CubeConnection lab={lab} />
        </div>
      ) : (
        <>
          <main className="practice-pair">
            <p className="practice-letters" aria-live="polite">
              {prompt?.letters}
            </p>
            {!prompt && <p className="practice-waiting">{trouble ? WAITING[trouble] : ""}</p>}
          </main>
          <About drill={drill} saving={saving} />
        </>
      )}
      <footer className="lab-dock practice-dock">
        {blocked || !prompt ? (
          <div className="practice-keys">
            <span />
            <button key="finish" type="button" onClick={() => actions.finish()}>
              {endWord(drill)}
            </button>
          </div>
        ) : (
          <Keys drill={drill} actions={actions} />
        )}
      </footer>
      <h1 className="lab-hidden">Practice, {holdWords(hold)}</h1>
    </>
  );
}

/** A round that ends by itself is stopped before its end. */
const endWord = ({ round }: DrillView) => (round === "free" ? "Finish" : "Stop");

function Last({ drill }: { drill: DrillView }) {
  const { feedback, right, done, left } = drill;
  const said = feedback && feedbackWords(feedback);
  return (
    <header className="practice-last" data-tone={said?.tone}>
      <span className="practice-sign" aria-hidden="true">
        {said?.sign}
      </span>
      <div>
        {/* First, because the words flow around it. */}
        <p className="practice-tally" aria-label={left === null ? `${right} right of ${done}` : `${left} left`}>
          {left !== null && `${left} left`}
          {left === null && done > 0 && (
            <>
              {right} of {done}
              <br />
              right
            </>
          )}
        </p>
        <div role="status" aria-label="Last pair">
          {said && (
            <div key={feedback.id}>
              <strong>{said.title}</strong>
              <p>{said.detail}</p>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

function About({ drill, saving }: { drill: DrillView; saving: SavingView }) {
  const { prompt } = drill;
  const words = aboutWords(drill);
  const unsaved = saving.waiting + saving.lost;
  return (
    <div className="practice-about" role="status" aria-label="This pair">
      {/* A button here would push the letters away. It is on the next screen, and every new attempt tries again. */}
      {unsaved > 0 && <p>! {unsaved} not saved. Tap Pause to see why.</p>}
      {words && <p>{words}</p>}
      {prompt?.shown && (
        <>
          <p className="practice-alg">{prompt.algorithm ?? "There is nothing to show for this pair."}</p>
          {prompt.isTurns && <p>These are the turns that the cube reported.</p>}
          {prompt.turned && <p>! This leaves the whole cube turned. Turn it back afterwards.</p>}
        </>
      )}
    </div>
  );
}

function Keys({ drill, actions }: { drill: DrillView; actions: PracticeActions }) {
  const { retry, round } = drill;
  const { number, shown } = drill.prompt!;
  return (
    <div className="practice-keys" data-round={round}>
      <button type="button" disabled={shown} onClick={() => actions.showAlgorithm(number)}>
        Show algorithm
      </button>
      <button type="button" onClick={() => actions.skip(number)}>
        {round === "sort" ? "Don't know" : "Skip"}
      </button>
      <button type="button" disabled={!retry} onClick={() => retry && actions.retry(number, retry.action)}>
        Retry{retry ? ` ${retry.letters}` : ""}
      </button>
      <button type="button" onClick={() => actions.pause()}>
        Pause
      </button>
      {round !== "free" && (
        <button type="button" onClick={() => actions.finish()}>
          Stop
        </button>
      )}
    </div>
  );
}

function Paused({ drill, problem, saving, actions }: Omit<DrillScreenProps, "lab">) {
  const { pausedIdle, trouble, hold, otherHold } = drill;
  return (
    <>
      <Last drill={drill} />
      <main className="practice-paused">
        <h1>Paused</h1>
        {pausedIdle && <p>Nothing was turned for a while.</p>}
        <p>{trouble === "disconnected" ? "The cube is not connected. Resume connects it." : "You may turn the cube. It counts for nothing until you go on."}</p>
        <p>{drill.round === "free" ? "Practice goes on until you tap Finish." : `${many(drill.left ?? 0, "pair")} left in this round.`}</p>
        <p>{holdWords(hold)}</p>
        {otherHold && (
          <div className="practice-box" data-ask="true">
            <h2>Do you use another solving orientation?</h2>
            <p>Your last few pairs are right with {holdWords(otherHold).toLowerCase()}. This changes the orientation for the whole app, and starts again with {drill.round === "free" ? "the same pairs" : "the pairs that are left"}.</p>
            {problem && (
              <p className="lab-warn" role="alert">
                ! {problem}
              </p>
            )}
            <button type="button" onClick={() => actions.useOtherHold()}>
              Use {holdWords(otherHold).toLowerCase()}
            </button>
          </div>
        )}
      </main>
      <footer className="lab-dock practice-dock">
        <Unsaved saving={saving} actions={actions} />
        <div className="practice-keys">
          <button key="finish" type="button" onClick={() => actions.finish()}>
            {endWord(drill)}
          </button>
          <button key="resume" type="button" className="lab-primary" onClick={() => actions.resume()}>
            Resume
          </button>
        </div>
      </footer>
    </>
  );
}
