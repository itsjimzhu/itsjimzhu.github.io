import { Fragment } from "react";
import type { CompareView, PairChip, PauseView, PracticeActions, SavingView } from "../../app/practiceTypes";
import { timeText } from "../timer/SolveScreens";
import { fasterWords, many, seconds, SIDES } from "./words";

interface ChoiceButtonsProps<T extends string | number | boolean | null> {
  label: string;
  className?: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChoose: (value: T) => void;
}

export function ChoiceButtons<T extends string | number | boolean | null>({ label, className = "lab-choices", options, value, onChoose }: ChoiceButtonsProps<T>) {
  return (
    <div className={className} role="group" aria-label={label}>
      {options.map(([name, text]) => (
        <button key={String(name)} type="button" aria-pressed={name === value} onClick={() => onChoose(name)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Each pair stays on one line, also "UBL-DBL". */
export function PairList({ pairs, most = Infinity }: { pairs: readonly PairChip[]; most?: number }) {
  return (
    <p className="practice-list">
      {pairs.slice(0, most).map(({ case: name, letters }) => (
        <Fragment key={name}>
          <span>{letters}</span>{" "}
        </Fragment>
      ))}
      {pairs.length > most && "…"}
    </p>
  );
}

/** The algorithm with the longest pause in it. */
export function Pause({ before, after, ms, isTurns, title }: PauseView & { title: string }) {
  return (
    <p>
      {title}: {before} <strong className="practice-mark">· {seconds(ms)} ·</strong> {after}
      {isTurns && " (as the cube reported it)"}
    </p>
  );
}

/** Times in columns, in the look of Statistics. */
export function Times({ columns, rows }: { columns: readonly string[]; rows: readonly (readonly [string, ...(number | null)[]])[] }) {
  return (
    <table className="lab-times lab-lines">
      <thead>
        <tr>
          <th />
          {columns.map((name) => (
            <th key={name}>{name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, ...times]) => (
          <tr key={name}>
            <td>{name}</td>
            {times.map((ms, i) => (
              <td key={i}>{timeText(ms)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The two algorithms beside each other, and which is faster. */
export function Compared({ compare, className = "lab-moves practice-compared" }: { compare: CompareView; className?: string }) {
  return (
    <>
      <p className="practice-hold">{fasterWords(compare)}</p>
      <table className={className}>
        <thead>
          <tr>
            <th scope="col"><span className="lab-hidden">Algorithm</span></th>
            <th scope="col">Tries</th>
            <th scope="col">Best</th>
            <th scope="col">Average</th>
            <th scope="col">Pause</th>
          </tr>
        </thead>
        <tbody>
          {compare.sides.map(({ id, tries, bestMs, averageMs, usualPause }, i) => (
            <tr key={id}>
              <th scope="row">{SIDES[i]}</th>
              <td>{tries}</td>
              <td>{seconds(bestMs)}</td>
              <td>{seconds(averageMs)}</td>
              <td>{seconds(usualPause?.ms ?? null)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** Says that saving fails, without stopping anything. */
export function Unsaved({ saving, actions }: { saving: SavingView; actions: PracticeActions }) {
  const { problem, waiting, lost } = saving;
  if (problem === null && lost === 0) return null;
  return (
    <div className="lab-message practice-unsaved" data-kind="problem">
      <div role="alert" aria-label="Saving">
        {problem !== null && (
          <p>
            ! {many(waiting, "attempt")} not saved. {problem}
          </p>
        )}
        {lost > 0 && <p>! {many(lost, "attempt")} could not be saved. That is a fault in the app.</p>}
      </div>
      {problem !== null && (
        <button type="button" onClick={() => actions.saveAgain()}>
          Save again
        </button>
      )}
    </div>
  );
}

export function HomeButton({ leave }: { leave: () => void }) {
  return (
    <button type="button" aria-label="Home" onClick={leave}>
      <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
        <path d="M3 11.5 12 4l9 7.5M6 9.5V20h12V9.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
