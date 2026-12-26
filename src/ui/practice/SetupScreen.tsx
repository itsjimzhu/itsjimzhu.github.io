import { useState } from "react";
import { SIZES, TIME_LIMITS, type Hold, type PairChip, type PracticeActions, type PracticeState, type SetupView } from "../../app/practiceTypes";
import type { LabController } from "../../app/types";
import { FACES, type Face } from "../../cube/moves";
import { CubeConnection } from "../lab/CubeConnection";
import { useLab } from "../lab/useLab";
import { COLOURS, canBeInFront } from "../library/colours";
import { ChoiceButtons, HomeButton, Unsaved } from "./parts";
import { holdWords, many } from "./words";

interface SetupScreenProps {
  state: PracticeState;
  actions: PracticeActions;
  lab: LabController;
  leave: () => void;
}

const KINDS = [["corner", "Corners"], ["edge", "Edges"]] as const;
/** More new pairs than this at once come back too late to learn them. */
const MANY_NEW = 20;

export function SetupScreen({ state, actions, lab, leave }: SetupScreenProps) {
  const { setup, problem, saving } = state;
  const { choice, pairs, chosen } = setup;
  const connected = useLab(lab, ({ connection }) => connection.status !== "disconnected");
  const supported = useLab(lab, ({ bluetoothSupported }) => bluetoothSupported);
  return (
    <>
      <header className="lab-header" data-tone="good">
        <div className="lab-top">
          <div className="practice-heading">
            <h1>Practice</h1>
            <p>{many(pairs.length, `${choice.kind} pair`)} with an algorithm</p>
          </div>
          <HomeButton leave={leave} />
        </div>
      </header>
      <div className="lab-panels">
        <section className="lab-panel" aria-label="What to practise">
          {pairs.length === 0 ? <NoAlgorithms kind={choice.kind} /> : <Pairs setup={setup} actions={actions} />}
          <HoldPart key={String(setup.changingHold)} setup={setup} actions={actions} problem={problem} />
          {pairs.length > 0 && <OptionsPart setup={setup} actions={actions} />}
          <CubeConnection lab={lab} />
        </section>
      </div>
      <footer className="lab-dock">
        <Unsaved saving={saving} actions={actions} />
        <ChoiceButtons label="Corners or edges" options={KINDS} value={choice.kind} onChoose={actions.setKind} />
        <div className="lab-actions">
          <button type="button" className="lab-primary" disabled={chosen.length === 0 || (!connected && !supported)} onClick={() => actions.start()}>
            {chosen.length === 0 ? "Choose pairs first" : `${connected || !supported ? "Start" : "Connect and start"}: ${many(chosen.length, "pair")}`}
          </button>
        </div>
      </footer>
    </>
  );
}

function NoAlgorithms({ kind }: { kind: "corner" | "edge" }) {
  return (
    <div className="practice-box">
      <p>There are no algorithms for {kind === "corner" ? "corners" : "edges"} yet. Import your sheet first. Practice then has something to ask and to show.</p>
      <a className="practice-link" href="#algorithms">
        Import algorithms
      </a>
    </div>
  );
}

function Pairs({ setup, actions }: { setup: SetupView; actions: PracticeActions }) {
  const { choice, pairs, missed, timed, chosen, matching, fresh, turned, without } = setup;
  const { which, size } = choice;
  const options = [
    ["all", "All"],
    ["letters", "First letter"],
    ["picked", "By hand"],
    ...(missed || which === "missed" ? ([["missed", `Missed: ${missed ?? "…"}`]] as const) : []),
    ...(timed || which === "slowest" ? ([["slowest", "Slowest"]] as const) : []),
  ] as const;
  return (
    <>
      <h2>Which pairs</h2>
      <ChoiceButtons label="Which pairs" options={options} value={which} onChoose={actions.setWhich} />
      {which === "letters" && <Letters setup={setup} actions={actions} />}
      {which === "picked" && <ByHand setup={setup} pairs={pairs} actions={actions} />}
      {which === "missed" && missed === 0 && <p>No pair was missed in its last few attempts.</p>}
      {which === "slowest" && timed === 0 && <p>No pair has a time yet.</p>}
      {which !== "picked" && (
        <>
          <h3>How many at a time</h3>
          <ChoiceButtons
            label="How many at a time"
            options={SIZES.filter((each) => each !== null || which !== "slowest").map((each) => [each, each === null ? "No limit" : String(each)] as const)}
            value={size === null && which === "slowest" ? 20 : size}
            onChoose={actions.setSize}
          />
        </>
      )}
      {which !== "picked" && size !== null && matching > chosen.length && (which === "all" || which === "letters") && (
        <p className="lab-small">First the ones you have not got right yet, then those you did longest ago.</p>
      )}
      {fresh > MANY_NEW && <p className="lab-warn">! {fresh} of these are new to you. Take 10 to 20 at a time: in a long list, a missed pair comes back late.</p>}
      {chosen.length > 0 && (
        <div className="practice-box">
          <p>
            <strong>{many(chosen.length, "pair")}</strong>
            {fresh > 0 && `, ${fresh} not got right yet`}
          </p>
          <p className="practice-list">{chosen.slice(0, 60).map(({ letters }) => letters).join("  ")}{chosen.length > 60 && " …"}</p>
        </div>
      )}
      {turned.length > 0 && (
        <p className="lab-warn">
          ! {turned.length > 8 ? `${turned.length} of these algorithms leave` : `The ${turned.length === 1 ? "algorithm" : "algorithms"} for ${turned.join(", ")} ${turned.length === 1 ? "leaves" : "leave"}`} the
          whole cube turned. Turn it back afterwards, or the next pair is judged wrong.
        </p>
      )}
      {without > 0 && <p className="lab-small">{many(without, "pair")} without an algorithm cannot be chosen.</p>}
    </>
  );
}

function Letters({ setup, actions }: { setup: SetupView; actions: PracticeActions }) {
  const { firsts, choice } = setup;
  const chosen = choice.letters[choice.kind];
  return (
    <div className="practice-grid" role="group" aria-label="First letters">
      {firsts.map(({ sticker, letter }) => (
        <button key={sticker} type="button" aria-pressed={chosen.includes(sticker)} onClick={() => actions.toggleLetter(sticker)}>
          {letter}
        </button>
      ))}
    </div>
  );
}

/** First the letter, then its pairs, because hundreds at once are too many to look through. */
function ByHand({ setup, pairs, actions }: { setup: SetupView; pairs: readonly PairChip[]; actions: PracticeActions }) {
  const { firsts, choice } = setup;
  const [open, setOpen] = useState<string | null>(null);
  const first = firsts.find(({ sticker }) => sticker === open) ?? firsts[0];
  const picked = new Set(choice.picked[choice.kind]);
  const count = (sticker: string) => pairs.filter((each) => each.first === sticker && picked.has(each.case)).length;
  return (
    <>
      <h3>First letter</h3>
      <div className="practice-grid" role="group" aria-label="Open a first letter">
        {firsts.map(({ sticker, letter }) => (
          <button key={sticker} type="button" aria-current={sticker === first.sticker ? "true" : undefined} aria-label={`${letter}, ${count(sticker)} picked`} onClick={() => setOpen(sticker)}>
            {letter}
            {count(sticker) > 0 && <small>{count(sticker)}</small>}
          </button>
        ))}
      </div>
      <h3>Pairs with {first.letter}</h3>
      <div className="practice-grid" role="group" aria-label={`Pairs with ${first.letter}`}>
        {pairs.filter((each) => each.first === first.sticker).map((each) => (
          <button key={each.case} type="button" aria-pressed={picked.has(each.case)} onClick={() => actions.togglePair(each.case)}>
            {each.letters}
          </button>
        ))}
      </div>
      {picked.size > 0 && (
        <button type="button" className="practice-small" onClick={() => actions.clearPicked()}>
          Clear the picked pairs
        </button>
      )}
    </>
  );
}

function HoldPart({ setup, actions, problem }: { setup: SetupView; actions: PracticeActions; problem: string | null }) {
  const { hold, holdChosen, changingHold } = setup;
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
        <p>{holdChosen ? "If this is wrong, every pair is judged wrong." : "Is this right? If not, every pair is judged wrong."}</p>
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

function OptionsPart({ setup, actions }: { setup: SetupView; actions: PracticeActions }) {
  const { patience, timeLimitS, besideInverse } = setup.options;
  return (
    <details className="lab-details">
      <summary>More settings</summary>
      <div className="practice-options">
        <h3>If you stop inside an algorithm, wait</h3>
        <ChoiceButtons
          label="Wait before judging"
          options={[["short", "0.7 s"], ["medium", "1 s"], ["long", "1.5 s"]] as const}
          value={patience}
          onChoose={(value) => actions.setOptions({ patience: value })}
        />
        <p className="lab-small">Choose longer if the app says that you did another pair before you had finished.</p>
        <h3>Time limit for each pair</h3>
        <ChoiceButtons
          label="Time limit"
          options={TIME_LIMITS.map((each) => [each, each === null ? "None" : `${each} s`] as const)}
          value={timeLimitS}
          onChoose={(value) => actions.setOptions({ timeLimitS: value })}
        />
        <h3>Each pair with its inverse</h3>
        <ChoiceButtons
          label="With its inverse"
          options={[[false, "No"], [true, "Yes"]] as const}
          value={besideInverse}
          onChoose={(value) => actions.setOptions({ besideInverse: value })}
        />
        <p className="lab-small">After AB comes BA, also if you did not choose it.</p>
      </div>
    </details>
  );
}
