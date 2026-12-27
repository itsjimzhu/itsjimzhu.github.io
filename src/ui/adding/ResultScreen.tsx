import { useEffect, useId, useState } from "react";
import type { AddingActions, AddingState, AddPair, Notation, ResultView } from "../../app/addingTypes";
import { holdWords, many } from "../practice/words";
import { Title } from "../library/parts";
import { Frame, NextButtons, TurnedSince, Turns } from "./parts";
import { cycleOf } from "./words";

interface ResultScreenProps {
  state: AddingState;
  result: ResultView;
  actions: AddingActions;
  leave: () => void;
  practise: (pair: AddPair) => void;
}

/** Save is where Done was, so a second touch there must not save what he has not looked at yet. */
export const LOOK_MS = 1000;

/** Which pair it is, how to write it down, and Save. Nothing is saved before that. */
export function ResultScreen({ state, result, actions, leave, practise }: ResultScreenProps) {
  const { wanted, saving, problem } = state;
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLooked(true), LOOK_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const { pair, hold, turns, cancelling, turnedSince, asked, same, others, canSave } = result;
  return (
    <Frame
      title={same ? "You have this one already" : "Is this right?"}
      leave={leave}
      label="What you did"
      dock={
        <>
          {problem && (
            <p className="lab-warn" role="alert">
              ! {problem}
            </p>
          )}
          {same ? (
            <NextButtons pair={pair} actions={actions} practise={practise} />
          ) : (
            <div className="lab-actions">
              <button key="again" type="button" disabled={saving} onClick={() => actions.start()}>
                Again
              </button>
              <button key="save" type="button" className="lab-primary" disabled={!looked || !canSave || saving} onClick={() => actions.save()}>
                {saving ? "Saving…" : `Save ${pair.letters}`}
              </button>
            </div>
          )}
        </>
      }
    >
      <div className="adding-pair" data-long={pair.letters.length > 2}>
        <Title>{pair.letters}</Title>
        <p>
          {pair.kind === "corner" ? "Corners" : "Edges"}, buffer {pair.buffer}
          <br />
          {cycleOf(pair)}
        </p>
      </div>
      {turnedSince && <TurnedSince />}
      {wanted && asked !== "this" && (
        <p className="lab-warn">
          ! You wanted {wanted.letters}, but this is {pair.letters}
          {asked === "inverse" && ", its inverse"}. {!same && `Save it as ${pair.letters}, or tap Again.`}
        </p>
      )}
      {same ? (
        <div className="practice-box">
          <p>✓ These turns are already saved for {pair.letters}, so there is nothing to save.</p>
          <p className="adding-alg">{same.text}</p>
          <p>{same.isMain ? "It is the main one." : "It is not the main one. You can change that under Algorithms."}</p>
        </div>
      ) : (
        <>
          <Notations result={result} actions={actions} saving={saving} />
          {others.length > 0 && <Others result={result} actions={actions} saving={saving} />}
        </>
      )}
      <Turns turns={turns} />
      <p className="lab-small">
        This is what the cube reported, not quite what you did: it reports a slice as two turns, and then names later turns differently.
        {cancelling > 0 && ` ${many(cancelling, "turn")} cancel${cancelling === 1 ? "s" : ""} out. That is normal with slices.`}
      </p>
      <p className="lab-small">Solving orientation: {holdWords(hold).toLowerCase()}. If you used another orientation, {pair.letters} is wrong: do it again in the right one.</p>
    </Frame>
  );
}

const Turned = () => <small>! Leaves the whole cube turned. Turn it back before the next pair.</small>;

function Notations({ result, actions, saving }: { result: ResultView; actions: AddingActions; saving: boolean }) {
  const { notations, choice, typed, check } = result;
  const id = useId();
  const pick = ({ text, wide, endsTurned }: Notation, i: number) => (
    <button key={text} type="button" aria-pressed={choice === i} disabled={saving} onClick={() => actions.choose(i)}>
      <span className="adding-alg">{text}</span>
      {wide && <small>With wide moves</small>}
      {endsTurned && <Turned />}
    </button>
  );
  return (
    <>
      <h2>Write it as</h2>
      {notations === null && <p role="status">Looking for a good way to write it…</p>}
      {notations?.length === 0 && <p>Nothing suitable was found. Type your own, or save the turns alone.</p>}
      {notations !== null && notations.length > 0 && (
        <div className="adding-picks" role="group" aria-label="Notation">
          {notations.map(pick)}
        </div>
      )}
      <label className="lab-field" data-chosen={choice === "typed"}>
        {choice === "typed" ? "✓ Your own" : "Or type your own"}
        <textarea
          rows={2}
          value={typed}
          disabled={saving}
          aria-describedby={id}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          onFocus={() => typed.trim() && actions.choose("typed")}
          onChange={({ target }) => actions.type(target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            event.currentTarget.blur();
          }}
        />
      </label>
      <p id={id} role="status" className="adding-check" data-ok={check?.ok}>
        {check?.ok === false && `! ${check.message}`}
        {check?.ok && `✓ This does ${result.pair.letters}.`}
        {check?.ok && !check.asPerformed && " Its turns differ from what you did. Both are saved."}
        {check?.ok && check.endsTurned && " ! It leaves the whole cube turned. Turn it back before the next pair."}
      </p>
    </>
  );
}

/** What he has already stays. He only says which one practice shows. */
function Others({ result, actions, saving }: { result: ResultView; actions: AddingActions; saving: boolean }) {
  const { pair, others, main } = result;
  return (
    <>
      <h2>
        {pair.letters} has {many(others.length, "algorithm")} already
      </h2>
      <p>{others.length === 1 ? "It stays." : "They stay."} Which one should be the main one, which practice shows?</p>
      <div className="adding-picks" role="group" aria-label="Main algorithm">
        {others.map(({ id, text, isTurns, isMain }) => (
          <button key={id} type="button" aria-pressed={main === id} disabled={saving} onClick={() => actions.chooseMain(id)}>
            <span className="adding-alg">{text}</span>
            <small>
              {isMain ? "The main one now" : "Saved"}
              {isTurns && ". Turns from the cube"}
            </small>
          </button>
        ))}
        <button type="button" aria-pressed={main === "new"} disabled={saving} onClick={() => actions.chooseMain("new")}>
          <span className="adding-alg">The new one</span>
        </button>
      </div>
    </>
  );
}
