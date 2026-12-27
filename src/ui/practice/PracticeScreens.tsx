import { useSyncExternalStore } from "react";
import type { PracticeController } from "../../app/practiceTypes";
import type { LabController } from "../../app/types";
import { useDoubleTapGuard } from "../lab/taps";
import { DrillScreen } from "./DrillScreen";
import { EndScreen } from "./EndScreen";
import { SetupScreen } from "./SetupScreen";
import "../lab/lab.css";
import "./practice.css";

export interface PracticeScreensProps {
  practice: PracticeController;
  lab: LabController;
  /** Goes to the app's home, or sets `asking` if attempts would be lost. */
  leave: () => void;
  asking: boolean;
  stay: () => void;
  leaveAnyway: () => void;
}

/** Choosing pairs, drilling them, and how it went. It fills the height of the screen. */
export function PracticeScreens({ practice, lab, leave, asking, stay, leaveAnyway }: PracticeScreensProps) {
  const state = useSyncExternalStore(practice.subscribe, practice.getState);
  const guard = useDoubleTapGuard();
  const { status, stage, trouble } = state;
  return (
    <div className="lab practice" onClickCapture={guard}>
      <div className="lab-screen" data-stage={stage} inert={asking}>
        {status !== "ready" && stage === "setup" && (
          <div className="practice-wait">
            <h1>Practice</h1>
            {status === "loading" ? (
              <p role="status">Loading your algorithms…</p>
            ) : (
              <p className="lab-warn" role="alert">
                ! {trouble}
              </p>
            )}
            <div className="lab-actions">
              {status === "failed" && (
                <button type="button" className="lab-primary" onClick={() => practice.actions.refresh()}>
                  Try again
                </button>
              )}
              <button type="button" onClick={leave}>
                Home
              </button>
            </div>
          </div>
        )}
        {status === "ready" && stage === "setup" && <SetupScreen state={state} actions={practice.actions} lab={lab} leave={leave} />}
        {stage === "drill" && <DrillScreen drill={state.drill} problem={state.problem} saving={state.saving} actions={practice.actions} lab={lab} />}
        {stage === "end" && <EndScreen end={state.end} saving={state.saving} actions={practice.actions} leave={leave} />}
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
