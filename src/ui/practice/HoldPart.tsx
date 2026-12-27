import { useState } from "react";
import type { Hold } from "../../app/practiceTypes";
import { FACES, type Face } from "../../cube/moves";
import { COLOURS, canBeInFront } from "../library/colours";
import { holdWords } from "./words";
import "../cube/cube.css";

interface HoldPartProps {
  hold: Hold;
  /** False if it is only the app's assumption. */
  holdChosen: boolean;
  changingHold: boolean;
  /** What goes wrong with the wrong hold. */
  otherwise: string;
  actions: { changeHold(open: boolean): void; saveHold(hold: Hold): void };
  problem: string | null;
}

/** How the cube is held, and the way to change it. Give it a new key when `changingHold` changes. Needs .practice around it. */
export function HoldPart({ hold, holdChosen, changingHold, otherwise, actions, problem }: HoldPartProps) {
  const [top, setTop] = useState<Face>(hold.top);
  const [front, setFront] = useState<Face | null>(hold.front);
  const trouble = problem && (
    <p className="lab-warn" role="alert">
      ! {problem}
    </p>
  );
  if (!changingHold) {
    return (
      <div className="practice-box" data-ask={!holdChosen}>
        <h2>How you hold the cube</h2>
        <p className="practice-hold">{holdWords(hold)}</p>
        <p>{holdChosen ? `If this is wrong, ${otherwise}.` : `Is this right? If not, ${otherwise}.`}</p>
        {trouble}
        <div className="lab-actions">
          <button key="change" type="button" onClick={() => actions.changeHold(true)}>
            Change
          </button>
          {!holdChosen && (
            <button key="yes" type="button" onClick={() => actions.saveHold(hold)}>
              Yes, this is right
            </button>
          )}
        </div>
      </div>
    );
  }
  const chosen: Hold | null = front && { top, front };
  return (
    <div className="practice-box">
      <h2>How you hold the cube</h2>
      <Colours
        label="On top"
        value={top}
        faces={FACES}
        onChoose={(face) => {
          setTop(face);
          if (front && !canBeInFront(face, front)) setFront(null);
        }}
      />
      <Colours label="In front" value={front} faces={FACES.filter((face) => canBeInFront(top, face))} onChoose={setFront} />
      {trouble}
      <div className="lab-actions">
        <button key="cancel" type="button" onClick={() => actions.changeHold(false)}>
          Cancel
        </button>
        <button key="save" type="button" disabled={!chosen} onClick={() => chosen && actions.saveHold(chosen)}>
          {chosen ? `Use ${holdWords(chosen).toLowerCase()}` : "Choose the front"}
        </button>
      </div>
    </div>
  );
}

function Colours({ label, value, faces, onChoose }: { label: string; value: Face | null; faces: readonly Face[]; onChoose: (face: Face) => void }) {
  return (
    <div role="group" aria-label={label}>
      <h3>{label}</h3>
      <div className="practice-colours">
        {faces.map((face) => (
          <button key={face} type="button" aria-pressed={face === value} onClick={() => onChoose(face)}>
            <span className="practice-swatch" data-colour={face} aria-hidden="true" />
            {COLOURS[face]}
          </button>
        ))}
      </div>
    </div>
  );
}
