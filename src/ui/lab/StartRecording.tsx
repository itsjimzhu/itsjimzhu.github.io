import { useState } from "react";
import type { LabController, LabState } from "../../app/types";
import { useLab } from "./useLab";

export function canRecord({ connection }: LabState): boolean {
  return connection.status === "connected" && connection.kind !== "replay";
}

const canAsk = ({ connection }: LabState) => connection.info?.capabilities.commands.requestFacelets ?? false;

/** Nothing if this cube cannot be asked for its state. */
export function CheckButton({ lab, text = "Check cube", primary }: { lab: LabController; text?: string; primary?: boolean }) {
  const request = useLab(lab, (state) => state.cube.request);
  const shown = useLab(lab, (state) => canRecord(state) && canAsk(state));
  if (!shown) return null;
  return (
    <button
      type="button"
      className={primary ? "lab-primary" : undefined}
      aria-busy={request === "waiting"}
      autoFocus={primary}
      onClick={() => lab.actions.requestState()}
    >
      {request === "waiting" ? "Checking…" : text}
    </button>
  );
}

/** Whether an exported recording is still here, and nobody has said that its file arrived. */
export function fileUnseen({ recording: { status, exported, fileSeen } }: LabState): boolean {
  return status === "stopped" && exported && !fileSeen;
}

/**
 * `ask(go)` calls `go` at once, or after the user has said that the exported file is there.
 * While `question` is not null, show it instead of the other buttons.
 */
export function useFileQuestion(lab: LabController) {
  const unseen = useLab(lab, fileUnseen);
  const [next, setNext] = useState<{ go: () => void } | null>(null);
  if (next && !unseen) setNext(null);

  const ask = (go: () => void) => (unseen ? setNext({ go }) : go());
  const question = next && unseen && (
    <div role="group" aria-labelledby="lab-file-question">
      <p id="lab-file-question">
        <strong>Is the file in your downloads?</strong> The app cannot see it. If it is not there, this recording will be lost.
      </p>
      <div className="lab-actions">
        <button
          key="again"
          type="button"
          onClick={() => {
            setNext(null);
            lab.actions.exportRecording();
          }}
        >
          No, save again
        </button>
        <button
          key="there"
          type="button"
          className="lab-primary"
          autoFocus
          onClick={() => {
            setNext(null);
            lab.actions.confirmFile();
            next.go();
          }}
        >
          Yes, it is there
        </button>
        <button key="back" type="button" onClick={() => setNext(null)}>
          Back
        </button>
      </div>
    </div>
  );
  return { ask, question: question || null };
}

/**
 * Starts a recording, but first asks about the last file, and then if the cube is not in
 * sync. While `question` is not null, show it instead of the other buttons. The one about
 * the cube goes away once in sync.
 */
export function useStartRecording(lab: LabController) {
  const unsure = useLab(lab, (state) => canRecord(state) && state.cube.sync !== "synced");
  const known = useLab(lab, (state) => state.cube.sync === "lost");
  const unanswered = useLab(lab, (state) => state.cube.request === "unanswered");
  const askable = useLab(lab, canAsk);
  const [asking, setAsking] = useState(false);
  if (asking && !unsure) setAsking(false);
  const file = useFileQuestion(lab);

  const start = () => file.ask(() => (unsure ? setAsking(true) : lab.actions.startRecording()));
  const question = asking && unsure && (
    <div role="group" aria-labelledby="lab-start-question">
      <p id="lab-start-question">
        <strong>! {known ? "The cube is out of sync." : "The cube's state is not known."}</strong>{" "}
        {unanswered && "It did not answer. "}A recording started now has no known start, so its moves are harder to check.
      </p>
      <div className="lab-actions">
        <CheckButton lab={lab} text="Check cube first" primary />
        <button
          key="anyway"
          type="button"
          onClick={() => {
            setAsking(false);
            lab.actions.startRecording();
          }}
        >
          Record anyway
        </button>
        <button key="back" type="button" autoFocus={!askable} onClick={() => setAsking(false)}>
          Back
        </button>
      </div>
    </div>
  );
  return { start, question: file.question ?? (question || null) };
}
