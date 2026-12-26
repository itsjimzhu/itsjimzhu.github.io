import { memo } from "react";
import { FACES } from "../../cube/moves";

const FACE_NAMES = { U: "Up", R: "Right", F: "Front", D: "Down", L: "Left", B: "Back" } as const;

/** Column and row of each face's top left sticker, laid out as in cube/facelets.ts. */
const PLACES = { U: [4, 1], R: [7, 4], F: [4, 4], D: [4, 7], L: [1, 4], B: [10, 4] } as const;

function spoken(facelets: string): string {
  return FACES.map((face, i) => {
    const stickers = facelets.slice(i * 9, i * 9 + 9);
    return `${FACE_NAMES[face]}: ${[0, 3, 6].map((row) => [...stickers.slice(row, row + 3)].join(" ")).join(", ")}`;
  }).join(". ");
}

/** The unfolded cube. Each letter names the face whose centre has that colour. Null draws it blank. */
export const CubeNet = memo(function CubeNet({ facelets }: { facelets: string | null }) {
  return (
    <div className="lab-net" role="img" aria-label={facelets ? `Cube stickers. ${spoken(facelets)}` : "Blank cube"}>
      {FACES.flatMap((face, i) =>
        Array.from({ length: 9 }, (_, sticker) => {
          const letter = facelets?.[i * 9 + sticker];
          const [column, row] = PLACES[face];
          return (
            <span
              key={`${face}${sticker}`}
              data-colour={letter}
              data-centre={sticker === 4 || undefined}
              style={{ gridColumn: column + (sticker % 3), gridRow: row + Math.floor(sticker / 3) }}
            >
              {letter}
            </span>
          );
        }),
      )}
    </div>
  );
});
