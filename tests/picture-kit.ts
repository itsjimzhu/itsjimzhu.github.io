// What the picture should show, found by really turning a cube with `cubing`, without src/algs/view.ts.
import type { Hold } from "../src/algs/hold";
import { writePieces } from "../src/cube/facelets";
import { FACES, type Face } from "../src/cube/moves";
import type { CubeState, KPuzzle } from "../src/cube/state";
import { fromFacelets } from "./algs-helpers";

/** The order of centres in `cubing`. */
const CENTRES: Face[] = ["U", "L", "F", "R", "B", "D"];
const ROTATIONS = ["", "x", "x2", "x'", "z", "z'"].flatMap((tip) => ["", "y", "y2", "y'"].map((spin) => `${tip} ${spin}`.trim()));

const centreAt = (state: CubeState, place: Face) => CENTRES[state.patternData.CENTERS.pieces[CENTRES.indexOf(place)]];

/** The whole cube, turned until these colours are on top and in front. */
export function reallyTurned(state: CubeState, { top, front }: Hold): CubeState {
  const turned = ROTATIONS.map((alg) => state.applyAlg(alg)).filter((each) => centreAt(each, "U") === top && centreAt(each, "F") === front);
  if (turned.length !== 1) throw new Error(`${turned.length} rotations give ${top}${front}`);
  return turned[0];
}

/** The colours at each place, in the order of cube/facelets.ts, also if the centres have moved. */
export function draw(state: CubeState): string {
  const colours = [...writePieces(state.patternData.EDGES, state.patternData.CORNERS)];
  FACES.forEach((face, i) => (colours[i * 9 + 4] = centreAt(state, face)));
  return colours.join("");
}

export const drawHeld = (cube: KPuzzle, facelets: string, hold: Hold) => draw(reallyTurned(fromFacelets(cube, facelets), hold));

/** The colours on the screen, in the same order, in the picture that is shown: flat or in 3D. */
export const picture = () => [...document.querySelectorAll<HTMLElement>(".cube-picture > span, .cube-3d [data-sticker]")].map((each) => each.dataset.colour ?? "").join("");
