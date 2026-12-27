import { useState } from "react";
import { MINUTES, SIZES, TIME_LIMITS, type BuiltInHere, type PairChip, type PracticeActions, type PracticeState, type SetupView } from "../../app/practiceTypes";
import type { LabController } from "../../app/types";
import { useLab } from "../lab/useLab";
import { LiveCube } from "../timer/LiveCube";
import { PressHint } from "../timer/press";
import { HoldPart } from "./HoldPart";
import { ChoiceButtons, PairList, Unsaved } from "./parts";
import { dayWords, many } from "./words";

interface SetupScreenProps {
  state: PracticeState;
  actions: PracticeActions;
  lab: LabController;
  start: Start;
  /** Space or a finger is down on the middle. */
  pressed: boolean;
}

interface Start {
  /** For the button. */
  text: string;
  /** How many pairs. */
  count: number;
  /** Null while nothing can start. Call it in a click or key press: it may connect the cube. */
  act: (() => void) | null;
}

const KINDS = [["corner", "Corners"], ["edge", "Edges"]] as const;
/** More new pairs than this at once come back too late to learn them. */
const MANY_NEW = 20;
const GOES_ON = "Practice goes on until you stop: tap Stop.";

/** What the main button does, and so what Space and a tap do. */
export function useStart({ setup }: PracticeState, actions: PracticeActions, lab: LabController): Start {
  const { choice, pairs, chosen, changingHold } = setup;
  const connected = useLab(lab, ({ connection }) => connection.status !== "disconnected");
  const supported = useLab(lab, ({ bluetoothSupported }) => bluetoothSupported);
  const isToday = choice.which === "today";
  /** With nothing to do today, it is for the weakest. */
  const isWeakest = isToday && chosen.length === 0 && setup.learned > 0;
  const count = isWeakest ? Math.min(setup.learned, choice.size ?? Infinity) : chosen.length;
  let text = `${connected || !supported ? "Start" : "Connect and start"}: ${many(count, "pair")}`;
  if (isToday && setup.today === null && pairs.length > 0) text = "One moment…";
  else if (count === 0) text = isToday && pairs.length > 0 ? "Nothing to practise today" : "Choose pairs first";
  else if (changingHold) text = "Choose the orientation first";
  else if (isWeakest) text = "Practise the weakest";
  const canStart = count > 0 && !changingHold && (connected || supported);
  return { text, count, act: canStart ? () => (isWeakest ? actions.startWeakest() : actions.start()) : null };
}

export function SetupScreen({ state, actions, lab, start, pressed }: SetupScreenProps) {
  const { setup, problem, saving } = state;
  const { choice, pairs } = setup;
  const kinds = KINDS.map(([kind, name]) => [kind, choice.which === "today" && setup.due[kind] > 0 ? `${name}: ${setup.due[kind]} due` : name] as const);
  const supported = useLab(lab, ({ bluetoothSupported }) => bluetoothSupported);
  return (
    <>
      <h1 className="lab-hidden">Alg training</h1>
      <ChoiceButtons className="timer-kinds" label="Corners or edges" options={kinds} value={choice.kind} onChoose={actions.setKind} />
      <div className="lab-panels timer-setup">
        <div className="timer-stage" data-press data-pressed={pressed}>
          <LiveCube lab={lab} hold={setup.hold} />
          {start.count > 0 && <p className="timer-number">{many(start.count, "pair")}</p>}
          {start.act ? <PressHint pressed={pressed} text="Tap or press space" /> : <p className="timer-hint">{start.text}</p>}
        </div>
        <section className="lab-panel" aria-label="What to practise">
          {!supported && <p className="lab-warn">! This browser cannot connect to a cube. Open this page in Chrome on Android or Windows.</p>}
          {setup.builtIn.putIn > 0 && pairs.length > 0 && <p>The app put in its {setup.builtIn.putIn} built-in algorithms, so you can start at once.</p>}
          {pairs.length === 0 ? <NoAlgorithms kind={choice.kind} {...setup.builtIn} actions={actions} /> : <Pairs setup={setup} actions={actions} />}
          <HoldPart key={String(setup.changingHold)} {...setup} otherwise="every pair is judged wrong" actions={actions} problem={problem} />
          {pairs.length > 0 && "speechSynthesis" in window && (
            <>
              <h2>Say the pairs</h2>
              <ChoiceButtons
                label="Say the pairs"
                options={[[false, "Off"], [true, "On"]] as const}
                value={setup.options.sayPairs}
                onChoose={(value) => actions.setOptions({ sayPairs: value })}
              />
            </>
          )}
          {pairs.length > 0 && <OptionsPart setup={setup} actions={actions} />}
          <p className="lab-small">{many(pairs.length, `${choice.kind} pair`)} with an algorithm.</p>
        </section>
      </div>
      <footer className="lab-dock">
        <Unsaved saving={saving} actions={actions} />
        <div className="lab-actions">
          <button type="button" className="lab-primary" disabled={!start.act} onClick={() => start.act?.()}>
            {start.text}
          </button>
        </div>
      </footer>
    </>
  );
}

function NoAlgorithms({ kind, problem, otherBuffer, actions }: BuiltInHere & { kind: "corner" | "edge"; actions: PracticeActions }) {
  const kinds = kind === "corner" ? "corners" : "edges";
  return (
    <div className="practice-box">
      <p>There are no algorithms for {kinds} here.</p>
      {problem && (
        <>
          <p className="lab-warn" role="alert">
            ! {problem}
          </p>
          <button type="button" onClick={() => actions.refresh()}>
            Try again
          </button>
        </>
      )}
      {otherBuffer ? (
        <p>
          The built-in ones are for the buffer {otherBuffer.for}, and yours is {otherBuffer.buffer}. Under Algorithms you can add or import your own, or change the buffer.
        </p>
      ) : (
        <p>Under Algorithms you can put in the built-in ones, or add or import your own.</p>
      )}
      <a className="practice-link" href="#algorithms">
        Open Algorithms
      </a>
    </div>
  );
}

function Pairs({ setup, actions }: { setup: SetupView; actions: PracticeActions }) {
  const { choice, pairs, missed, timed, chosen, only, matching, fresh, turned, without } = setup;
  const { which, size } = choice;
  const options = [
    ["today", "Today"],
    ["all", "All"],
    ["letters", hasNames(setup) ? "First sticker" : "First letter"],
    ["picked", "By hand"],
    ...(missed || which === "missed" ? ([["missed", `Missed: ${missed ?? "…"}`]] as const) : []),
    ...(timed || which === "slowest" ? ([["slowest", "Slowest"]] as const) : []),
    ...(setup.learned > 0 || which === "weakest" ? ([["weakest", "Weakest"]] as const) : []),
  ] as const;
  if (only) {
    return (
      <>
        <h2>{setup.compare ? "Compare:" : setup.speed ? "Speed drill:" : "Only"} {only.letters}</h2>
        <div className="practice-box">
          <p>{GOES_ON}</p>
          <p>Your own choice of pairs is kept for next time.</p>
          <div className="lab-actions">
            <button type="button" onClick={() => actions.chooseOwn()}>
              Back to my own choice
            </button>
          </div>
        </div>
        <LeavesTurned turned={turned} />
      </>
    );
  }
  const ways = (
    <>
      <h2>Which pairs</h2>
      <ChoiceButtons label="Which pairs" options={options} value={which} onChoose={actions.setWhich} />
    </>
  );
  if (which === "today") {
    return (
      <>
        {ways}
        <TodayPart setup={setup} actions={actions} />
        <LeavesTurned turned={turned} />
      </>
    );
  }
  return (
    <>
      {ways}
      {which === "weakest" && <p className="lab-small">Those you have most likely forgotten by now.</p>}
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
          <PairList pairs={chosen} most={60} />
          <p>{GOES_ON}</p>
        </div>
      )}
      <LeavesTurned turned={turned} />
      {without > 0 && <p className="lab-small">{many(without, "pair")} without an algorithm cannot be chosen.</p>}
    </>
  );
}

function TodayPart({ setup, actions }: { setup: SetupView; actions: PracticeActions }) {
  const { today, choice, sorting, learned, changingHold } = setup;
  const minutes = (
    <>
      <h3>How long</h3>
      <ChoiceButtons label="How long" options={MINUTES.map((each) => [each, `${each} min`] as const)} value={choice.minutes} onChoose={actions.setMinutes} />
    </>
  );
  if (!today) return minutes;
  const { review, fresh, reviewLeft, estimateMs, next } = today;
  const count = review + fresh;
  return (
    <>
      <div className="practice-box">
        <p>
          <strong>{[review > 0 ? `${review + reviewLeft} to review` : "Nothing to review", ...(fresh > 0 ? [`${fresh} new`] : [])].join(", ")}.</strong>
          {count > 0 && ` About ${many(Math.max(1, Math.round(estimateMs / 60_000)), "minute")}.`}
        </p>
        {reviewLeft > 0 && <p>The {review} weakest come now, the rest next time. New pairs wait.</p>}
        {review === 0 && next && <p>Next: {next.count} {dayWords(next.inDays)}.</p>}
        {count > 0 && <p>The round ends by itself, once each pair was right from memory.</p>}
        {review === 0 && count > 0 && learned > 0 && (
          <button type="button" disabled={changingHold} onClick={() => actions.startWeakest()}>
            Practise the weakest
          </button>
        )}
      </div>
      {minutes}
      {sorting.left > 0 && (
        <div className="practice-box">
          <p>Know many of these already? Find out: each pair once. Not asked yet: {sorting.left}.</p>
          <p>You can stop at any time and go on later.</p>
          <button type="button" disabled={changingHold} onClick={() => actions.startSorting()}>
            Find out: {many(sorting.now, "pair")}
          </button>
        </div>
      )}
    </>
  );
}

function LeavesTurned({ turned }: { turned: readonly string[] }) {
  if (turned.length === 0) return null;
  return (
    <p className="lab-warn">
      ! {turned.length > 8 ? `${turned.length} of these algorithms leave` : `The ${turned.length === 1 ? "algorithm" : "algorithms"} for ${turned.join(", ")} ${turned.length === 1 ? "leaves" : "leave"}`} the
      whole cube turned. Turn it back afterwards, or the next pair is judged wrong.
    </p>
  );
}

/** Sticker names instead of letters. They need more room. */
const hasNames = ({ firsts }: SetupView) => firsts.some(({ sticker, letter }) => sticker === letter);

function Letters({ setup, actions }: { setup: SetupView; actions: PracticeActions }) {
  const { firsts, choice } = setup;
  const chosen = choice.letters[choice.kind];
  return (
    <div className="practice-grid" data-names={hasNames(setup)} role="group" aria-label="First letters">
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
      <h3>First {hasNames(setup) ? "sticker" : "letter"}</h3>
      <div className="practice-grid" data-names={hasNames(setup)} role="group" aria-label="Open a first letter">
        {firsts.map(({ sticker, letter }) => (
          <button key={sticker} type="button" aria-current={sticker === first.sticker ? "true" : undefined} aria-label={`${letter}, ${count(sticker)} picked`} onClick={() => setOpen(sticker)}>
            {letter}
            {count(sticker) > 0 && <small>{count(sticker)}</small>}
          </button>
        ))}
      </div>
      <h3>Pairs with {first.letter}</h3>
      <div className="practice-grid" data-names={hasNames(setup) && "pairs"} role="group" aria-label={`Pairs with ${first.letter}`}>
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
        {setup.choice.which !== "today" && (
          <>
            <h3>Each pair with its inverse</h3>
            <ChoiceButtons
              label="With its inverse"
              options={[[false, "No"], [true, "Yes"]] as const}
              value={besideInverse}
              onChoose={(value) => actions.setOptions({ besideInverse: value })}
            />
            <p className="lab-small">After AB comes BA, also if you did not choose it.</p>
          </>
        )}
      </div>
    </details>
  );
}