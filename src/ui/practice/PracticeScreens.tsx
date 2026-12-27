import { useRef, useSyncExternalStore } from "react";
import type { PracticeController, PracticeState } from "../../app/practiceTypes";
import type { LabController } from "../../app/types";
import { useDoubleTapGuard } from "../lab/taps";
import { Questions } from "../timer/Orientation";
import { usePress } from "../timer/press";
import { DrillScreen, isBlocked } from "./DrillScreen";
import { EndScreen } from "./EndScreen";
import { SetupScreen, useStart } from "./SetupScreen";
import "../lab/lab.css";
import "../timer/timer.css";
import "./practice.css";

export interface PracticeScreensProps {
  practice: PracticeController;
  lab: LabController;
  /** He is about to leave, and attempts would be lost. */
  asking: boolean;
  stay: () => void;
  leaveAnyway: () => void;
}

/** Space or a tap starts a round, pauses it and goes on, or stops a speed drill. Elsewhere they do nothing special. */
function whatPressDoes({ status, stage, drill }: PracticeState, start: (() => void) | null, actions: PracticeController["actions"]) {
  if (stage === "setup") return status === "ready" ? start : null;
  if (stage === "end") return null;
  if (drill.phase === "paused") return () => actions.resume();
  if (isBlocked(drill) || !drill.prompt) return null;
  return () => (drill.round === "speed" ? actions.finish() : actions.pause());
}

/** Choosing pairs, drilling them, and how it went. It fills the height of the screen. */
export function PracticeScreens({ practice, lab, asking, stay, leaveAnyway }: PracticeScreensProps) {
  const state = useSyncExternalStore(practice.subscribe, practice.getState);
  const guard = useDoubleTapGuard();
  const { status, stage, trouble, setup, problem } = state;
  const isNew = status === "ready" && stage === "setup" && (!setup.holdChosen || setup.askLetters || setup.askBuffers);
  const page = useRef<HTMLDivElement>(null);
  const start = useStart(state, practice.actions, lab);
  const { pressed, handlers } = usePress(page, asking || isNew ? null : whatPressDoes(state, start.act, practice.actions));
  if (isNew) {
    return (
      <div className="lab timer-solving" onClickCapture={guard}>
        <h1 className="lab-hidden">Alg training</h1>
        {problem && (
          <p className="lab-warn" role="alert">
            ! {problem}
          </p>
        )}
        <Questions {...setup} save={practice.actions.saveHold} />
      </div>
    );
  }
  return (
    <div className="lab practice" ref={page} onClickCapture={guard} {...handlers}>
      <div className="lab-screen" data-stage={stage} inert={asking}>
        {status !== "ready" && stage === "setup" && (
          <div className="practice-wait">
            <h1>Alg training</h1>
            {status === "loading" ? (
              <p role="status">Loading your algorithms…</p>
            ) : (
              <p className="lab-warn" role="alert">
                ! {trouble}
              </p>
            )}
            {status === "failed" && (
              <div className="lab-actions">
                <button type="button" className="lab-primary" onClick={() => practice.actions.refresh()}>
                  Try again
                </button>
              </div>
            )}
          </div>
        )}
        {status === "ready" && stage === "setup" && <SetupScreen state={state} actions={practice.actions} lab={lab} start={start} pressed={pressed} />}
        {stage === "drill" && <DrillScreen drill={state.drill} problem={state.problem} saving={state.saving} actions={practice.actions} lab={lab} pressed={pressed} />}
        {stage === "end" && <EndScreen end={state.end} mainId={state.mainId} problem={state.problem} saving={state.saving} actions={practice.actions} />}
      </div>
      {asking && (
        <div className="lab-backdrop practice-bottom" onKeyDown={(event) => event.key === "Escape" && stay()}>
          <div className="lab-dialog" role="alertdialog" aria-modal="true" aria-labelledby="practice-leave" aria-describedby="practice-leave-why">
            <h2 id="practice-leave">Leave and lose what is not saved?</h2>
            <p id="practice-leave-why">Not saved yet: {state.saving.waiting}. Stay to try again.</p>
            <div className="lab-actions">
              <button type="button" className="lab-primary" autoFocus onClick={stay}>
                Stay here
              </button>
              <button type="button" className="lab-warning" onClick={leaveAnyway}>
                Leave and lose it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
