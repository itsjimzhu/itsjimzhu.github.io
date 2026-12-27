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
  /** It cannot be changed now, because something is about to start with it. */
  locked?: boolean;
}

/**
 * How the cube is held, and the way to change it. The colour in front comes last and is used at
 * once, so none is ever shown as chosen without being used. Until then nothing may start.
 * Give it a new key when `changingHold` changes. Needs .practice around it.
 */
export function HoldPart({ hold, holdChosen, changingHold, otherwise, actions, problem, locked = false }: HoldPartProps) {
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
        <h2>Your solving orientation</h2>
        <p className="practice-hold">{holdWords(hold)}</p>
        <p>{holdChosen ? `If this is wrong, ${otherwise}.` : `Is this right? If not, ${otherwise}.`}</p>
        {trouble}
        <div className="lab-actions">
          <button key="change" type="button" disabled={locked} onClick={() => actions.changeHold(true)}>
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
  return (
    <div className="practice-box">
      <h2>Your solving orientation</h2>
      <Colours
        label="On top"
        value={top}
        faces={FACES}
        onChoose={(face) => {
          setTop(face);
          setFront(null);
        }}
      />
      <Colours
        label="In front"
        value={front}
        faces={FACES.filter((face) => canBeInFront(top, face))}
        onChoose={(face) => {
          setFront(face);
          actions.saveHold({ top, front: face });
        }}
      />
      <p>Tap the colour in front, also if it stays the same. It is then used at once.</p>
      {trouble}
      <div className="lab-actions">
        <button key="cancel" type="button" onClick={() => actions.changeHold(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Needs .practice around it. */
export function Colours({ label, value, faces, onChoose }: { label: string; value: Face | null; faces: readonly Face[]; onChoose: (face: Face) => void }) {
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
