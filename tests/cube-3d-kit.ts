// What the cube in 3D should show, worked out apart from src/ui/cube: with matrices, from the axes of
// the gyro, where the app uses quaternions and the places in the hold. And what it does show, from the
// transforms in the page.
import type { Hold } from "../src/algs/hold";
import { FACES, type Face } from "../src/cube/moves";

type Row = [number, number, number];
type Matrix = [Row, Row, Row];
export interface Seen {
  colour: string;
  /** The middle of the sticker and the way it faces, in the axes of CSS. A piece is 1 wide. */
  at: Row;
  facing: Row;
}

const times = (m: Matrix, v: Row): Row => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) as Row;
const chain = (...all: Matrix[]): Matrix =>
  all.reduce((a, b) => a.map((r) => [0, 1, 2].map((c) => r[0] * b[0][c] + r[1] * b[1][c] + r[2] * b[2][c])) as Matrix);
const flip = (m: Matrix): Matrix => [0, 1, 2].map((r) => [0, 1, 2].map((c) => m[c][r])) as Matrix;
const plus = (a: Row, b: Row): Row => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** Rodrigues. In the axes of CSS it is what `rotate3d` means. */
function about([x, y, z]: Row, degrees: number): Matrix {
  const [s, c] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
  const d = 1 - c;
  return [
    [c + x * x * d, x * y * d - z * s, x * z * d + y * s],
    [y * x * d + z * s, c + y * y * d, y * z * d - x * s],
    [z * x * d - y * s, z * y * d + x * s, c + z * z * d],
  ];
}

/** Reads a CSS transform: what it does to a square that lies at the middle and faces the viewer. */
function placed(transform: string): { turn: Matrix; at: Row } {
  let turn: Matrix = about([1, 0, 0], 0);
  let at: Row = [0, 0, 0];
  for (const [, name, list] of transform.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const n = list.split(",").map(parseFloat);
    if (name === "translate3d") at = plus(at, times(turn, n as Row));
    else if (name === "rotateX") turn = chain(turn, about([1, 0, 0], n[0]));
    else if (name === "rotateY") turn = chain(turn, about([0, 1, 0], n[0]));
    else if (name === "rotate3d") turn = chain(turn, about(n.slice(0, 3) as Row, n[3]));
    else throw new Error(`Unknown transform ${name}`);
  }
  return { turn, at };
}

export function drawn(): Seen[] {
  const whole = placed(document.querySelector<HTMLElement>(".cube-3d-cube")!.style.transform).turn;
  return [...document.querySelectorAll<HTMLElement>("[data-sticker]")].map((each) => {
    const { turn, at } = placed(each.style.transform);
    return { colour: each.dataset.colour ?? "", at: times(whole, at), facing: times(whole, times(turn, [0, 0, 1])) };
  });
}

/** The axes of the gyro: x to red, y to blue, z to white. Columns and rows as drawn in cube/facelets.ts. */
const SIDES: Record<Face, [facing: Row, columns: Row, rows: Row]> = {
  U: [[0, 0, 1], [1, 0, 0], [0, -1, 0]],
  R: [[1, 0, 0], [0, 1, 0], [0, 0, -1]],
  F: [[0, -1, 0], [1, 0, 0], [0, 0, -1]],
  D: [[0, 0, -1], [1, 0, 0], [0, 1, 0]],
  L: [[-1, 0, 0], [0, -1, 0], [0, 0, -1]],
  B: [[0, 1, 0], [-1, 0, 0], [0, 0, -1]],
};
/** From someone who looks at the cube (right, away, up) to the axes of CSS, then to the usual view from above and the right. */
const TO_CSS: Matrix = [[1, 0, 0], [0, 0, -1], [0, -1, 0]];
const VIEW = chain(about([1, 0, 0], -25), about([0, 1, 0], -32), TO_CSS);

export interface Look {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** From the cube's axes to the room's. */
function fromLook({ x, y, z, w }: Look): Matrix {
  const size = Math.hypot(x, y, z);
  return size < 1e-9 ? about([0, 0, 1], 0) : about([x / size, y / size, z / size], (2 * Math.atan2(size, w) * 180) / Math.PI);
}

/** Part of the way from one look to the next, along the shortest turn. */
export function partWay(a: Look, b: Look, part: number): Matrix {
  const [from, to] = [fromLook(a), fromLook(b)];
  const step = chain(flip(from), to);
  const cosine = Math.max(-1, Math.min(1, (step[0][0] + step[1][1] + step[2][2] - 1) / 2));
  const angle = Math.acos(cosine);
  if (angle < 1e-7) return from;
  const s = 2 * Math.sin(angle);
  const axis: Row = [(step[2][1] - step[1][2]) / s, (step[0][2] - step[2][0]) / s, (step[1][0] - step[0][1]) / s];
  return chain(from, about(axis, (angle * part * 180) / Math.PI));
}

/** From the cube's axes to the person's, right after they hold it that way. */
function heldAs({ top, front }: Hold): Matrix {
  const up = SIDES[top][0];
  const away = SIDES[front][0].map((v) => -v) as Row;
  const right: Row = [away[1] * up[2] - away[2] * up[1], away[2] * up[0] - away[0] * up[2], away[0] * up[1] - away[1] * up[0]];
  return [right, away, up];
}

/** `now` and `zero` are what the gyro says, at this moment and when it was reset. Without them the cube stands in the hold. */
export function expected(facelets: string, hold: Hold, now?: Matrix, zero?: Look): Seen[] {
  const held = heldAs(hold);
  const turned = now && zero ? chain(held, flip(fromLook(zero)), now) : held;
  const all = chain(VIEW, turned);
  return [...facelets].map((colour, i) => {
    const [facing, columns, rows] = SIDES[FACES[Math.floor(i / 9)]];
    const [column, row] = [(i % 3) - 1, Math.floor((i % 9) / 3) - 1];
    const at = [0, 1, 2].map((k) => facing[k] * 1.5 + columns[k] * column + rows[k] * row) as Row;
    return { colour, at: times(all, at), facing: times(all, facing) };
  });
}

/** How far the drawing is off, in widths of a piece: the sticker that is furthest from one of its colour, place and side. */
export function worst(seen: Seen[], wanted: Seen[]): number {
  const off = (a: Seen, b: Seen) => (a.colour === b.colour ? Math.hypot(...a.at.map((v, i) => v - b.at[i]), ...a.facing.map((v, i) => v - b.facing[i])) : Infinity);
  return Math.max(...wanted.map((each) => Math.min(...seen.map((other) => off(each, other)))));
}
