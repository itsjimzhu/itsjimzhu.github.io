import { useRef, useSyncExternalStore } from "react";
import type { AddingActions, AddingController, AddingState, AddPair, Stage } from "../../app/addingTypes";
import type { LabController } from "../../app/types";
import { CubeConnection } from "../lab/CubeConnection";
import { useDoubleTapGuard } from "../lab/taps";
import { useLab } from "../lab/useLab";
import { useVisibleHeight } from "../library/height";
import { Title } from "../library/parts";
import { HoldPart } from "../practice/HoldPart";
import { holdWords } from "../practice/words";
import { Frame, NextButtons, TurnedSince, Turns } from "./parts";
import { ResultScreen } from "./ResultScreen";
import { cycleOf, otherWords } from "./words";
import "../lab/lab.css";
import "../practice/practice.css";
import "./adding.css";

export interface AddScreensProps {
  adding: AddingController;
  lab: LabController;
  /** Goes to the app's home, unless something is open or would be lost. */
  leave: () => void;
  leaveAnyway: () => void;
  practise: (pair: AddPair) => void;
}

/** Adding an algorithm by doing it on the cube. It fills the height of the screen, with the buttons in reach of a thumb. */
export function AddScreens({ adding, lab, leave, leaveAnyway, practise }: AddScreensProps) {
  const state = useSyncExternalStore(adding.subscribe, adding.getState);
  const guard = useDoubleTapGuard();
  const page = useRef<HTMLDivElement>(null);
  useVisibleHeight(page);
  const { actions } = adding;
  const { status, stage, question } = state;
  return (
    <div className="lab practice adding" ref={page} onClickCapture={guard}>
      <div className="lab-screen" inert={question !== null}>
        {status !== "ready" ? (
          <Loading state={state} actions={actions} leave={leave} />
        ) : (
          <Shown state={state} actions={actions} lab={lab} leave={leave} practise={practise} />
        )}
      </div>
      {/* Always here, because screen readers can miss one that is added together with its text. */}
      <div className="lab-hidden" role="status" aria-label="Now">
        {status === "ready" && spoken(stage)}
      </div>
      {question && <Question question={question} stage={stage} actions={actions} leaveAnyway={leaveAnyway} />}
    </div>
  );
}

function spoken(stage: Stage): string {
  switch (stage.name) {
    case "doing":
      return { wait: "Wait. Keep the cube still.", go: "Go.", check: "Checking." }[stage.phase];
    case "failed":
      return stage.message;
    case "other":
      return otherWords(stage).title;
    case "result":
      return `This is ${stage.result.pair.letters}.`;
    case "saved":
      return `${stage.pair.letters} saved.`;
    default:
      return "";
  }
}

interface PartProps {
  state: AddingState;
  actions: AddingActions;
  lab: LabController;
  leave: () => void;
  practise: (pair: AddPair) => void;
}

function Shown(props: PartProps) {
  const { state, actions, leave, practise } = props;
  const { stage } = state;
  switch (stage.name) {
    case "ready":
      return <Ready {...props} waiting={stage.waiting} />;
    case "doing":
      return <DoingScreen stage={stage} wanted={state.wanted} actions={actions} />;
    case "failed":
    case "other":
      return <NotTaken {...props} stage={stage} />;
    case "result":
      return <ResultScreen state={state} result={stage.result} actions={actions} leave={leave} practise={practise} />;
    case "saved":
      return <Saved stage={stage} wanted={state.wanted} actions={actions} leave={leave} practise={practise} />;
  }
}

function Loading({ state, actions, leave }: { state: AddingState; actions: AddingActions; leave: () => void }) {
  const failed = state.status === "failed";
  return (
    <div className="practice-wait">
      <h1>Add an algorithm</h1>
      {failed ? (
        <p className="lab-warn" role="alert">
          ! {state.trouble}
        </p>
      ) : (
        <p role="status">Loading…</p>
      )}
      <div className="lab-actions">
        {failed && (
          <button type="button" className="lab-primary" onClick={() => actions.refresh()}>
            Try again
          </button>
        )}
        <button type="button" onClick={leave}>
          Home
        </button>
      </div>
    </div>
  );
}

function Wanted({ wanted }: { wanted: AddPair }) {
  return (
    <div className="practice-box">
      <h2>You want to add {wanted.letters}</h2>
      <p>{cycleOf(wanted)}. If you do another pair, the app says so.</p>
    </div>
  );
}

/** The button that starts, which also connects. */
function StartButton({ lab, text, actions, changingHold = false }: { lab: LabController; text: string; actions: AddingActions; changingHold?: boolean }) {
  const connected = useLab(lab, ({ connection }) => connection.status !== "disconnected");
  const supported = useLab(lab, ({ bluetoothSupported }) => bluetoothSupported);
  return (
    <button key="start" type="button" className="lab-primary" disabled={changingHold || (!connected && !supported)} onClick={() => actions.start()}>
      {changingHold ? "Choose the orientation first" : connected || !supported ? text : `Connect and ${text.toLowerCase()}`}
    </button>
  );
}

function Ready({ state, actions, lab, leave, waiting }: PartProps & { waiting: boolean }) {
  const { wanted, hold, holdChosen, changingHold, problem, builtIn } = state;
  return (
    <Frame
      title="Add an algorithm"
      leave={leave}
      label="Before you start"
      dock={
        <div className="lab-actions">
          {waiting ? (
            <>
              <button key="cancel" type="button" onClick={() => actions.cancel()}>
                Cancel
              </button>
              <button key="waiting" type="button" disabled>
                Connecting…
              </button>
            </>
          ) : (
            <StartButton lab={lab} text="Start" actions={actions} changingHold={changingHold} />
          )}
        </div>
      }
    >
      {wanted && <Wanted wanted={wanted} />}
      {builtIn.putIn > 0 && <p>The app put in its {builtIn.putIn} built-in algorithms. Yours are saved beside them.</p>}
      {builtIn.problem && (
        <div className="practice-box">
          <p className="lab-warn" role="alert">
            ! The built-in algorithms were not put in. {builtIn.problem}
          </p>
          <button type="button" onClick={() => actions.refresh()}>
            Try again
          </button>
        </div>
      )}
      <ol className="adding-steps">
        <li>Tap Start and keep the cube still. It does not have to be solved.</li>
        <li>When it says Go, do your algorithm once.</li>
        <li>Tap Done. The app says which pair it is, and you choose whether to save it.</li>
      </ol>
      <HoldPart
        key={String(changingHold)}
        hold={hold}
        holdChosen={holdChosen}
        changingHold={changingHold}
        otherwise="the app names the wrong pair"
        actions={actions}
        problem={problem}
        locked={waiting}
      />
      <CubeConnection lab={lab} />
    </Frame>
  );
}

const PHASES = {
  wait: { sign: "…", title: "Wait", text: "Keep the cube still." },
  go: { sign: "▶", title: "Go", text: "Do your algorithm once, then tap Done." },
  check: { sign: "…", title: "Checking", text: "Keep the cube still." },
} as const;
const NOTES = {
  "too-soon": "No turn has arrived yet. Do your algorithm, then tap Done.",
  late: "Your turns arrived after you tapped Done. Tap Done again when you have finished.",
} as const;

/** Every part keeps its place, so that Done does not move under the thumb. */
function DoingScreen({ stage, wanted, actions }: { stage: Extract<Stage, { name: "doing" }>; wanted: AddPair | null; actions: AddingActions }) {
  const { phase, hold, turns, note } = stage;
  const { sign, title, text } = PHASES[phase];
  return (
    <>
      <main className="adding-now" data-phase={phase}>
        <p className="adding-hold">
          {holdWords(hold)}
          {wanted && <strong>. Wanted: {wanted.letters}</strong>}
        </p>
        <h1>
          <span aria-hidden="true">{sign}</span> {title}
        </h1>
        <p className="adding-say">{text}</p>
        {note && (
          <p className="lab-warn" role="alert">
            ! {NOTES[note]}
          </p>
        )}
      </main>
      <Turns turns={turns} live />
      <footer className="lab-dock">
        <div className="lab-actions">
          <button key="cancel" type="button" onClick={() => actions.cancel()}>
            Cancel
          </button>
          <button key="again" type="button" disabled={phase === "wait"} onClick={() => actions.start()}>
            Again
          </button>
        </div>
        <div className="lab-actions">
          <button key="done" type="button" className="lab-primary adding-done" disabled={phase !== "go"} onClick={() => actions.done()}>
            Done
          </button>
        </div>
      </footer>
    </>
  );
}

function NotTaken({ state, stage, actions, lab, leave }: PartProps & { stage: Extract<Stage, { name: "failed" | "other" }> }) {
  const other = stage.name === "other" ? otherWords(stage) : null;
  const hopeless = stage.name === "failed" && stage.hopeless;
  return (
    <Frame
      title={other?.title ?? "That did not work"}
      tone="problem"
      leave={leave}
      label="What happened"
      dock={
        <div className="lab-actions">
          {hopeless ? (
            <button key="home" type="button" onClick={leave}>
              Home
            </button>
          ) : (
            <StartButton lab={lab} text="Try again" actions={actions} />
          )}
        </div>
      }
    >
      <p className="adding-why">{other ? `${other.what} ${other.next}` : stage.name === "failed" && stage.message}</p>
      <p>Nothing was saved.{!hopeless && " You can start from the cube as it is now."}</p>
      {stage.name === "other" && stage.turnedSince && <TurnedSince />}
      {stage.name === "other" && <p>Orientation: {holdWords(stage.hold).toLowerCase()}.</p>}
      {state.wanted && <p>Wanted: {state.wanted.letters}, {cycleOf(state.wanted)}.</p>}
      {stage.turns.count > 0 && <Turns turns={stage.turns} />}
    </Frame>
  );
}

function Saved({ stage, wanted, actions, leave, practise }: { stage: Extract<Stage, { name: "saved" }>; wanted: AddPair | null; actions: AddingActions; leave: () => void; practise: (pair: AddPair) => void }) {
  const { pair, text, isTurns, isMain, endsTurned, mainFailed } = stage;
  return (
    <Frame title="Saved" leave={leave} label="Saved" dock={<NextButtons pair={pair} actions={actions} practise={practise} />}>
      <Title>✓ {pair.letters} is saved</Title>
      <p className="adding-alg">{text}</p>
      {isTurns && <p>These are the turns that the cube reported.</p>}
      {mainFailed ? (
        <p className="lab-warn">! It is saved, but the main algorithm could not be changed. You can change it under Algorithms.</p>
      ) : (
        <p>{isMain ? `It is the main algorithm for ${pair.letters}.` : `The main algorithm for ${pair.letters} stays the one you had.`}</p>
      )}
      {endsTurned && <p className="lab-warn">! It leaves the whole cube turned. Turn the cube back before the next pair.</p>}
      {wanted && <p>You still want to add {wanted.letters}.</p>}
    </Frame>
  );
}

function Question({ question, stage, actions, leaveAnyway }: { question: "again" | "leave"; stage: Stage; actions: AddingActions; leaveAnyway: () => void }) {
  const letters = stage.name === "result" ? stage.result.pair.letters : "it";
  return (
    <div className="lab-backdrop practice-bottom" onKeyDown={(event) => event.key === "Escape" && actions.keep()}>
      <div className="lab-dialog" role="alertdialog" aria-modal="true" aria-labelledby="adding-lose" aria-describedby="adding-lose-why">
        <h2 id="adding-lose">Lose this {letters}?</h2>
        <p id="adding-lose-why">It is not saved.</p>
        <div className="lab-actions">
          <button key="keep" type="button" className="lab-primary" autoFocus onClick={() => actions.keep()}>
            Keep it
          </button>
          <button key="lose" type="button" className="lab-warning" onClick={question === "again" ? () => actions.loseAndStart() : leaveAnyway}>
            {question === "again" ? "Lose it, do it again" : "Lose it and leave"}
          </button>
        </div>
      </div>
    </div>
  );
}