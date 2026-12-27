/**
 * Where the 54 stickers are on a cube drawn with CSS 3D, and what a turn does to them.
 *
 * Everything is by place, as in algs/view.ts: U is the face on top as it is held. The axes
 * are those of CSS: x to the right, y down, z towards the viewer. In these a clockwise turn,
 * seen from outside, is a positive angle about the direction in which the face points.
 */
import type { SeenStickers } from "../../algs/view";
import { FACES, type Face } from "../../cube/moves";

export type Vector = readonly [x: number, y: number, z: number];

/** The way each face points. */
export const OUTWARD: Record<Face, Vector> = { U: [0, -1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, 1, 0], L: [-1, 0, 0], B: [0, 0, -1] };

/** Lays a square that faces the viewer on a face, with its columns and rows as in cube/facelets.ts. */
export const FACE_TURN: Record<Face, string> = {
  U: "rotateX(90deg)",
  R: "rotateY(90deg)",
  F: "",
  D: "rotateX(-90deg)",
  L: "rotateY(-90deg)",
  B: "rotateY(180deg)",
};
/** The way each face's columns and rows run after that. */
const ALONG: Record<Face, readonly [columns: Vector, rows: Vector]> = {
  U: [[1, 0, 0], [0, 0, 1]],
  R: [[0, 0, -1], [0, 1, 0]],
  F: [[1, 0, 0], [0, 1, 0]],
  D: [[1, 0, 0], [0, 0, -1]],
  L: [[0, 0, 1], [0, 1, 0]],
  B: [[-1, 0, 0], [0, 1, 0]],
};

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: Vector, b: Vector, times = 1): Vector => [a[0] + b[0] * times, a[1] + b[1] * times, a[2] + b[2] * times];

/** A quarter of a turn about a face's direction, clockwise as seen from outside. */
function quarter(v: Vector, face: Face, clockwise: boolean): Vector {
  const n = OUTWARD[face];
  const cross: Vector = [n[1] * v[2] - n[2] * v[1], n[2] * v[0] - n[0] * v[2], n[0] * v[1] - n[1] * v[0]];
  const along = dot(n, v);
  const sign = clockwise ? 1 : -1;
  return [n[0] * along + sign * cross[0], n[1] * along + sign * cross[1], n[2] * along + sign * cross[2]];
}

/** The middle of each sticker, in the order of cube/facelets.ts. A piece is 1 wide, so the cube reaches to 1.5. */
export const MIDDLES: readonly Vector[] = FACES.flatMap((face) =>
  Array.from({ length: 9 }, (_, i) => add(add(add([0, 0, 0], OUTWARD[face], 1.5), ALONG[face][0], (i % 3) - 1), ALONG[face][1], Math.floor(i / 3) - 1)),
);

/** Where each sticker is drawn while nothing turns. 1em is the width of a piece. */
export const AT_REST: readonly string[] = MIDDLES.map((_, i) => {
  const face = FACES[Math.floor(i / 9)];
  return `${FACE_TURN[face]} translate3d(${(i % 3) - 1}em, ${Math.floor((i % 9) / 3) - 1}em, 1.5em)`.trim();
});

export interface Turn {
  face: Face;
  clockwise: boolean;
}

export const inLayer = (place: number, face: Face): boolean => dot(MIDDLES[place], OUTWARD[face]) > 0.75;

const placeAt = new Map(MIDDLES.map((v, i) => [v.join(), i]));

/** `from[place]`: where the sticker that is at `place` after the turn was before it. */
const cameFrom = ({ face, clockwise }: Turn): number[] =>
  // Adding 0 turns -0 into 0.
  MIDDLES.map((v, place) => (inLayer(place, face) ? placeAt.get(quarter(v, face, !clockwise).map((x) => x + 0).join())! : place));

const TURNS = FACES.flatMap((face) => [true, false].map((clockwise) => ({ face, clockwise }))).map((turn) => ({ turn, from: cameFrom(turn) }));

/** Where the sticker that is at `place` after the turn was before it. */
export const before = (place: number, { face, clockwise }: Turn): number =>
  TURNS[FACES.indexOf(face) * 2 + (clockwise ? 0 : 1)].from[place];

/**
 * The turn, or two turns, that lead from one picture to the other. Null if it takes more, or if
 * they are the same. Only for moving the picture: what the cube really did is the tracker's to say.
 *
 * Two clockwise turns of a side end like two anticlockwise ones. `latest`, the last turn that
 * the cube reported, tells which it was.
 */
export function turnsBetween(old: SeenStickers, now: SeenStickers, latest: Turn | null = null): readonly Turn[] | null {
  const leadsTo = (from: SeenStickers, { from: places }: (typeof TURNS)[number]) => now.every((colour, i) => colour === from[places[i]]);
  if (old.every((colour, i) => colour === now[i])) return null;
  const one = TURNS.find((each) => leadsTo(old, each));
  if (one) return [one.turn];
  const likely = TURNS.filter(({ turn }) => turn.face === latest?.face && turn.clockwise === latest.clockwise);
  for (const first of [...likely, ...TURNS]) {
    const between = first.from.map((place) => old[place]);
    const second = TURNS.find((each) => leadsTo(between, each));
    if (second) return [first.turn, second.turn];
  }
  return null;
}
