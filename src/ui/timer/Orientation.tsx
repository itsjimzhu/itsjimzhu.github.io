/** The solving orientation on the home page: the line by the scramble, the chooser, and the two questions on a first visit. */
import { useState } from "react";
import type { Hold } from "../../algs/hold";
import type { LetteringScheme } from "../../algs/lettering";
import { SOLVED_FACELETS } from "../../cube/facelets";
import { FACES, type Face } from "../../cube/moves";
import { Cube3D } from "../cube/Cube3D";
import { ChoosingMotion } from "../cube/motion";
import { canBeInFront } from "../library/colours";
import { LettersChoice } from "../LettersChoice";
import { Colours } from "../practice/HoldPart";
import { holdWords } from "../practice/words";
import "../practice/practice.css";

export function OrientationLine({ label, hold, onChange }: { label: string; hold: Hold; onChange: () => void }) {
  return (
    <div className="timer-orientation">
      <p>
        <span>{label}</span> <b>{holdWords(hold)}</b>
      </p>
      <button type="button" aria-label="Change the solving orientation" onClick={onChange}>
        Change
      </button>
    </div>
  );
}

interface QuestionsProps {
  hold: Hold;
  holdChosen: boolean;
  askLetters: boolean;
  /** He tapped Change, so begin with the chooser. */
  changing?: boolean;
  save: (hold: Hold, letters?: LetteringScheme) => void | Promise<void>;
  /** Saved, or cancelled. */
  onDone?: () => void;
}

/** What is still to be asked: the orientation, then the letters. Both are saved together, so whoever leaves halfway is asked both again. */
export function Questions({ hold, holdChosen, askLetters, changing = false, save, onDone }: QuestionsProps) {
  const [choosing, setChoosing] = useState(changing);
  const [answer, setAnswer] = useState(holdChosen && !changing ? hold : null);
  const finish = async (next: Hold, letters?: LetteringScheme) => {
    await save(next, letters);
    onDone?.();
  };
  const use = (next: Hold) => (askLetters ? setAnswer(next) : void finish(next));
  const cancel = () => {
    setChoosing(false);
    onDone?.();
  };
  if (answer) return <AskLetters onChoose={(letters) => void finish(answer, letters)} />;
  if (choosing) return <ChooseOrientation saved={hold} onUse={use} onCancel={cancel} />;
  return <AskOrientation hold={hold} onYes={() => use(hold)} onChange={() => setChoosing(true)} />;
}

/** On a first visit, before the scramble or round. The cube cannot be dragged here, or it would seem to change the answer. */
function AskOrientation({ hold, onYes, onChange }: { hold: Hold; onYes: () => void; onChange: () => void }) {
  return (
    <main className="timer-stage timer-orient" data-ask="true">
      <h2>Is this your solving orientation?</h2>
      <Cube3D facelets={SOLVED_FACELETS} hold={hold} />
      <p className="practice-hold">{holdWords(hold)}</p>
      <p>You scramble and solve with the cube this way round.</p>
      <div className="lab-actions">
        <button type="button" onClick={onChange}>
          Change
        </button>
        <button type="button" className="lab-primary" onClick={onYes}>
          Yes
        </button>
      </div>
    </main>
  );
}

/** On a first visit, after the orientation. The first tap is the answer. */
function AskLetters({ onChoose }: { onChoose: (letters: LetteringScheme) => void }) {
  return (
    <main className="timer-stage timer-orient">
      <h2>Which letters do you use?</h2>
      <p>Pairs are written this way everywhere. You can change it later in Settings.</p>
      <LettersChoice value={null} onChoose={onChoose} />
    </main>
  );
}

/** He turns the cube, or taps the colours. Nothing is saved before "Use this". */
function ChooseOrientation({ saved, onUse, onCancel }: { saved: Hold; onUse: (hold: Hold) => void; onCancel: () => void }) {
  const [hold, setHold] = useState(saved);
  const [motion] = useState(() => new ChoosingMotion(saved, setHold));
  const { top, front } = hold;
  // If the new top was in front or behind, the old top comes to the front.
  const putOnTop = (face: Face) => setHold({ top: face, front: canBeInFront(face, front) ? front : top });
  return (
    <main className="timer-stage timer-orient practice">
      <h2>Turn the cube to your solving orientation</h2>
      <Cube3D facelets={SOLVED_FACELETS} hold={hold} motion={motion} onDrop={motion.drop} />
      <p className="practice-hold" role="status">
        {holdWords(hold)}
      </p>
      <div className="timer-colours">
        <Colours label="On top" value={top} faces={FACES} onChoose={putOnTop} />
        <Colours label="In front" value={front} faces={FACES.filter((face) => canBeInFront(top, face))} onChoose={(face) => setHold({ top, front: face })} />
      </div>
      <div className="lab-actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="lab-primary" onClick={() => onUse(hold)}>
          Use this
        </button>
      </div>
    </main>
  );
}
