/**
 * The cube as someone holding it sees it. The cube reports stickers and turns by colour,
 * whatever way it is held, and all that is tracked, recorded or saved stays that way.
 * This is only for showing: use it last, just before drawing.
 */
import { FACES, type Face, type QuarterTurn } from "../cube/moves";
import { frameOf, type Hold } from "./hold";

const OPPOSITE: Record<Face, Face> = { U: "D", D: "U", F: "B", B: "F", R: "L", L: "R" };

/** The faces that each face's columns and rows run towards, as drawn in cube/facelets.ts. */
const TOWARDS: Record<Face, readonly [columns: Face, rows: Face]> = {
  U: ["R", "F"],
  R: ["B", "D"],
  F: ["R", "D"],
  D: ["R", "B"],
  L: ["F", "D"],
  B: ["L", "D"],
};

/**
 * The colour at each place. The places are in the order of cube/facelets.ts, but U is the
 * face on top in this hold, F the one in front, and so on. It is a list, not a string, so
 * that it cannot be taken for a state.
 */
export type SeenStickers = readonly Face[];

/** How far one step towards a neighbouring face moves within the nine stickers of `face`. */
function stepOn(face: Face, towards: Face): number {
  const [columns, rows] = TOWARDS[face];
  if (towards === columns) return 1;
  if (towards === rows) return 3;
  return towards === OPPOSITE[columns] ? -1 : -3;
}

/** `facelets` is a cube's state, by colour. */
export function stickersAsHeld(facelets: string, hold: Hold): SeenStickers {
  const frame = frameOf(hold);
  return FACES.flatMap((place) => {
    const face = frame[place];
    const [column, row] = TOWARDS[place].map((side) => stepOn(face, frame[side]));
    const centre = FACES.indexOf(face) * 9 + 4;
    return [-1, 0, 1].flatMap((down) => [-1, 0, 1].map((across) => facelets[centre + across * column + down * row] as Face));
  });
}

/** What someone holding it this way calls a turn that the cube reported. */
export function turnAsHeld(turn: QuarterTurn, hold: Hold): QuarterTurn {
  const frame = frameOf(hold);
  const place = FACES.find((each) => frame[each] === turn[0])!;
  return turn.endsWith("'") ? `${place}'` : place;
}

/** The other way round: what the cube reports for a turn named by the person holding it. */
export function turnAsReported(turn: QuarterTurn, hold: Hold): QuarterTurn {
  const face = frameOf(hold)[turn[0] as Face];
  return turn.endsWith("'") ? `${face}'` : face;
}
