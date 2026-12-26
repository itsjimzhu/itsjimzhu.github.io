/**
 * How the cube is held: which centre is on top and which is in front. Centres are
 * named by face letter as in facelets.ts, so U is the colour of the U centre.
 *
 * There is deliberately no default hold here. Callers pass the user's setting.
 */
import { FACES, type Face } from "../cube/moves";

export interface Hold {
  top: Face;
  front: Face;
}

/** `frame[place]` is the centre now at that place, as seen by the person holding the cube. */
export type Frame = Readonly<Record<Face, Face>>;
export type Axis = "x" | "y" | "z";

/** After a clockwise rotation, each place shows the centre that was at the place listed here. */
const COMES_FROM: Record<Axis, Record<Face, Face>> = {
  x: { U: "F", B: "U", D: "B", F: "D", R: "R", L: "L" },
  y: { F: "R", L: "F", B: "L", R: "B", U: "U", D: "D" },
  z: { U: "L", R: "U", D: "R", L: "D", F: "F", B: "B" },
};

const UNTURNED = Object.fromEntries(FACES.map((face) => [face, face])) as Frame;

export function rotateFrame(frame: Frame, axis: Axis, quarterTurns: number): Frame {
  let turned = frame;
  for (let i = 0; i < ((quarterTurns % 4) + 4) % 4; i++) {
    const before = turned;
    turned = Object.fromEntries(FACES.map((place) => [place, before[COMES_FROM[axis][place]]])) as Frame;
  }
  return turned;
}

export const holdOf = (frame: Frame): Hold => ({ top: frame.U, front: frame.F });

interface Rotation {
  hold: Hold;
  frame: Frame;
  /** The rotation that goes from U on top and F in front to this hold. */
  alg: string;
}

const ROTATIONS: readonly Rotation[] = (
  [["x", 0], ["x", 1], ["x", 2], ["x", 3], ["z", 1], ["z", 3]] as [Axis, number][]
).flatMap(([axis, amount]) =>
  [0, 1, 2, 3].map((turns) => {
    const frame = rotateFrame(rotateFrame(UNTURNED, axis, amount), "y", turns);
    const alg = [...Array<string>(amount).fill(axis), ...Array<string>(turns).fill("y")].join(" ");
    return { hold: holdOf(frame), frame, alg };
  }),
);

export const HOLDS: readonly Hold[] = ROTATIONS.map(({ hold }) => hold);
export const ROTATION_ALGS: readonly string[] = ROTATIONS.map(({ alg }) => alg);

export function isHold({ top, front }: Hold): boolean {
  return HOLDS.some((hold) => hold.top === top && hold.front === front);
}

/** Throws if top and front are the same or opposite faces. */
function rotationTo({ top, front }: Hold): Rotation {
  const found = ROTATIONS.find(({ hold }) => hold.top === top && hold.front === front);
  if (!found) throw new Error(`A cube cannot be held with ${top} on top and ${front} in front.`);
  return found;
}

export const frameOf = (hold: Hold): Frame => rotationTo(hold).frame;
export const rotationAlg = (hold: Hold): string => rotationTo(hold).alg;
