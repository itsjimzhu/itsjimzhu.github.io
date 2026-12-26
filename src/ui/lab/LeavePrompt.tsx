import type { LabController } from "../../app/types";
import { fileUnseen } from "./StartRecording";
import { useLab } from "./useLab";

/** The way out of the Lab. src/app/LabPage.tsx decides, because the back gesture leads there too. */
export interface LabExit {
  /** Goes to the app's home, or sets `asking` if a recording would be lost. */
  leave: () => void;
  /** The back gesture calls `close` before it leaves. Returns the function that ends it. */
  closeFirst: (close: () => void) => () => void;
  asking: boolean;
  stay: () => void;
  leaveAnyway: () => void;
}

/** At the bottom of the screen, within reach of a thumb. */
export function LeavePrompt({ lab, exit }: { lab: LabController; exit: LabExit }) {
  const running = useLab(lab, (state) => state.recording.status === "recording");
  const sent = useLab(lab, fileUnseen);
  return (
    <div
      className="lab-backdrop"
      data-place="bottom"
      onKeyDown={(event) => {
        if (event.key === "Escape") exit.stay();
      }}
    >
      <div className="lab-dialog" role="alertdialog" aria-modal="true" aria-labelledby="lab-leave" aria-describedby="lab-leave-why">
        <h2 id="lab-leave">{sent ? "Is the file in your downloads?" : "Leave and lose the recording?"}</h2>
        <p id="lab-leave-why">
          {running && "A recording is running, and it is not saved."}
          {sent && "The app cannot see it. If it is not there, stay here and save again."}
          {!running && !sent && "Your last recording is not saved."} Leaving the Lab throws it
          away.
        </p>
        <div className="lab-actions">
          <button key="stay" type="button" className="lab-primary" autoFocus onClick={exit.stay}>
            Stay here
          </button>
          <button key="leave" type="button" className="lab-warning" onClick={exit.leaveAnyway}>
            {sent ? "It is there, leave" : "Leave and lose it"}
          </button>
        </div>
      </div>
    </div>
  );
}
