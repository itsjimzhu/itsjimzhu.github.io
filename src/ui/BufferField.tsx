import { SCHEMES, schemeName, type LetteringScheme } from "../algs/lettering";
import type { PieceKind } from "../algs/stickers";
import "./lab/lab.css";

/** "UF (C)", or only "UF" with sticker names. */
export const withLetter = (lettering: LetteringScheme, kind: PieceKind, name: string) => (schemeName(lettering) === "names" ? name : `${name} (${lettering[kind][name]})`);

interface BufferFieldProps {
  kind: PieceKind;
  value: string;
  lettering: LetteringScheme;
  onChoose: (sticker: string) => void;
}

/** One of the 24 stickers. It saves nothing itself, and needs only .lab around it. */
export function BufferField({ kind, value, lettering, onChoose }: BufferFieldProps) {
  return (
    <label className="lab-field">
      {kind === "edge" ? "Edge buffer" : "Corner buffer"}
      <select value={value} onChange={({ target }) => onChoose(target.value)}>
        {Object.keys(SCHEMES.usual[kind]).map((sticker) => (
          <option key={sticker} value={sticker}>
            {withLetter(lettering, kind, sticker)}
          </option>
        ))}
      </select>
    </label>
  );
}
