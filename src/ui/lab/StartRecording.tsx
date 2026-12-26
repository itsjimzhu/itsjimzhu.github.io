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

/**
 * Starts a recording, but first asks if the cube is not in sync. While `question` is
 * not null, show it instead of the other buttons. It goes away once in sync.
 */
export function useStartRecording(lab: LabController) {
  const unsure = useLab(lab, (state) => canRecord(state) && state.cube.sync !== "synced");
  const known = useLab(lab, (state) => state.cube.sync === "lost");
  const unanswered = useLab(lab, (state) => state.cube.request === "unanswered");
  const askable = useLab(lab, canAsk);
  const [asking, setAsking] = useState(false);
  if (asking && !unsure) setAsking(false);

  const start = () => (unsure ? setAsking(true) : lab.actions.startRecording());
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
  return { start, question: question || null };
}
