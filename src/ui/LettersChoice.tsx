import { SCHEMES, schemeName, type LetteringScheme, type SchemeName } from "../algs/lettering";
import "./lab/lab.css";

const READY: readonly [name: SchemeName, title: string, about: string][] = [
  ["speffz", "Speffz", "A to X, by face: U L F R B D."],
  ["usual", "U F R B L D", "A to X, by face in this order."],
  ["names", "Sticker names", "No letters: UBL-FDR for corners, LU-DR for edges."],
];

/** A pair stays on one line. */
const example = ({ corner, edge }: LetteringScheme) => (
  <>
    <span>UBL-FDR</span> is {corner.UBL + corner.FDR}, and <span>LU-DR</span> is {edge.LU + edge.DR}.
  </>
);

interface LettersChoiceProps {
  /** Null while nothing is chosen, as in a first question. */
  value: LetteringScheme | null;
  /** Save it as the setting `lettering`. */
  onChoose: (scheme: LetteringScheme) => void;
}

/** How pairs are shown. It saves nothing itself, and needs only .lab around it, so that it can be used on any page. */
export function LettersChoice({ value, onChoose }: LettersChoiceProps) {
  const chosen = value && schemeName(value);
  return (
    <div className="letters-choice" role="group" aria-label="Letters">
      {READY.map(([name, title, about]) => (
        <button key={name} type="button" aria-pressed={name === chosen} onClick={() => onChoose(SCHEMES[name])}>
          {title}
          <small>
            {about} {name !== "names" && example(SCHEMES[name])}
          </small>
        </button>
      ))}
      {value && !chosen && (
        <button type="button" aria-pressed="true">
          Your own letters
          <small>{example(value)}</small>
        </button>
      )}
    </div>
  );
}
