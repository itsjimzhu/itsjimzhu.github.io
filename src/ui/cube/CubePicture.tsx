import { memo } from "react";
import type { Hold } from "../../algs/hold";
import { stickersAsHeld } from "../../algs/view";
import { SOLVED_FACELETS } from "../../cube/facelets";
import { FACES } from "../../cube/moves";
import { COLOURS, holdText } from "../library/colours";
import "./cube.css";

const FACE_NAMES = { U: "Up", R: "Right", F: "Front", D: "Down", L: "Left", B: "Back" } as const;

/** Column and row of each face's top left sticker, laid out as in cube/facelets.ts. */
const PLACES = { U: [4, 1], R: [7, 4], F: [4, 4], D: [4, 7], L: [1, 4], B: [10, 4] } as const;

function spoken(colours: readonly string[]): string {
  return FACES.map((face, i) => {
    const rows = [0, 3, 6].map((row) => colours.slice(i * 9 + row, i * 9 + row + 3).join(" "));
    return `${FACE_NAMES[face]}: ${rows.join(", ")}`;
  }).join(". ");
}

/** For screen readers: every side, as in the hold. The flat and the 3D picture say the same. */
export function pictureLabel(facelets: string | null, hold: Hold | null): string {
  if (!hold) return "Blank cube";
  if (!facelets) return `Blank cube, ${holdText(hold)}`;
  return `Cube stickers. ${spoken(stickersAsHeld(facelets, hold).map((colour) => COLOURS[colour].toLowerCase()))}`;
}

interface CubePictureProps {
  /** A state as in cube/facelets.ts, by colour, whatever the hold. Null draws only the centres, which never move. */
  facelets: string | null;
  /** Null, while it is not known yet, draws no colours. */
  hold: Hold | null;
}

/**
 * The unfolded cube, in colours only, as it looks to someone holding it this way: all six sides
 * at once. `Cube3D` shows the same in 3D. The page says which hold it is.
 */
export const CubePicture = memo(function CubePicture({ facelets, hold }: CubePictureProps) {
  const stickers = hold && stickersAsHeld(facelets ?? SOLVED_FACELETS, hold);
  return (
    <div className="cube-picture" role="img" aria-label={pictureLabel(facelets, hold)} data-blank={!facelets || !hold}>
      {FACES.flatMap((face, i) =>
        Array.from({ length: 9 }, (_, sticker) => {
          const isCentre = sticker === 4;
          const [column, row] = PLACES[face];
          return (
            <span
              key={`${face}${sticker}`}
              data-colour={facelets || isCentre ? stickers?.[i * 9 + sticker] : undefined}
              data-centre={isCentre || undefined}
              style={{ gridColumn: column + (sticker % 3), gridRow: row + Math.floor(sticker / 3) }}
            />
          );
        }),
      )}
    </div>
  );
});
