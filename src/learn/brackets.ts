/**
 * Finds notation for turns that were done: [B, C] and [A: [B, C]] that spell exactly the
 * same turns. Everything here is by place, in the hold of the person.
 *
 * It works in two steps:
 * 1. Readings. The cube reports M as R L', and names later turns from its core, which M
 *    turned. So each run of turns may contain a slice or not, and each choice changes what
 *    the later turns were. Only readings that leave the cube as it was held are kept.
 * 2. Brackets. If W = A B C B' C' A', then A' W A = [B, C], and B' [B, C] = C B' C'. So
 *    cut W for A, cut what is left for B, and what is left then must be B' turned round
 *    by some C. Cuts can fall inside a run, or leave a layer turned further than it was,
 *    because turns cancel where the parts meet.
 *
 * `findBrackets` is a generator that stops often, so that its caller can pause or give up.
 */
import { FACES } from "../cube/moves";
import { rotateFrame, type Frame } from "../algs/hold";
import type { PieceKind } from "../algs/stickers";
import { AXES, LAYERS, amountsOf, axisOf, invert, join, runOf, sameWord, type Run, type Word } from "./words";

export interface Bracket {
  text: string;
  /** Lower is better. */
  cost: number;
  /** The text has wide moves in it. */
  wide: boolean;
}

/** Longer than any commutator, and short enough to search in reasonable time. */
export const MAX_RUNS = 30;

/** Enough for any real algorithm. A long row of turns of two opposite faces could take for ever. */
const MAX_VISITS = 20_000;

/** How much dearer than the cheapest a reading may be. */
const SLACK = 1.01;

/** For each axis, how the first face turns with the slice, and how the slice turns the core. */
const SLICES = [
  { first: 1, core: -1 }, // M is R and L', and turns the core as x'
  { first: 1, core: -1 }, // E is U and D', and turns the core as y'
  { first: -1, core: 1 }, // S is F' and B, and turns the core as z
] as const;

const HOME = Object.fromEntries(FACES.map((face) => [face, face])) as Frame;

export interface Reading {
  word: Run[];
  cost: number;
}

/** How many motions a run looks like, and a little more for a less likely reading. */
function runCost(first: number, slice: number, last: number, isWide: boolean): number {
  const faces = (first ? 1 : 0) + (last ? 1 : 0);
  if (!slice) return faces;
  return faces === 0 ? 1 : isWide ? 1.5 : 1.5 + faces;
}

/**
 * What the person may have done, cheapest first. `wides` also allows a slice together with
 * faces about the same axis, as in r, which is R M'.
 */
export function* readings(turns: Word, wides: boolean): Generator<void, Reading[]> {
  let found: Reading[] = [];
  // Every turn as it is, which is always possible. The visits can run out before that is reached.
  let limit = turns.reduce((sum, run) => sum + amountsOf(run).filter(Boolean).length, 0) + SLACK;
  const stack: { at: number; frame: Frame; cost: number; word: Run[] }[] = [{ at: 0, frame: HOME, cost: 0, word: [] }];
  for (let visits = 1; stack.length > 0 && visits < MAX_VISITS; visits++) {
    if (visits % 64 === 0) yield;
    const { at, frame, cost, word } = stack.pop()!;
    if (cost + turns.length - at > limit) continue;
    if (at === turns.length) {
      if (FACES.some((face) => frame[face] !== face)) continue;
      found.push({ word: join(word), cost });
      limit = Math.min(limit, cost + SLACK);
      continue;
    }
    const [coreFirst, , coreLast] = amountsOf(turns[at]);
    const coreLayers = LAYERS[axisOf(turns[at])];
    // Which axis that is for the person now, and whether it is the other way round.
    const place = FACES.find((face) => frame[face] === coreLayers[0])!;
    const axis = LAYERS.findIndex((layers) => layers[0] === place || layers[2] === place);
    const [first, last] = LAYERS[axis][0] === place ? [coreFirst, coreLast] : [coreLast, coreFirst];
    const { first: sign, core } = SLICES[axis];
    // The stack is last in, first out, so readings with slices come first. They are often cheaper.
    for (let slice = 0; slice < 4; slice++) {
      const run = runOf(axis, first - sign * slice, slice, last + sign * slice);
      const [firstLeft, , lastLeft] = amountsOf(run);
      if (slice && !wides && (firstLeft || lastLeft)) continue;
      const isWide = (!lastLeft && firstLeft === ((-sign * slice) & 3)) || (!firstLeft && lastLeft === ((sign * slice) & 3));
      stack.push({
        at: at + 1,
        frame: slice ? rotateFrame(frame, AXES[axis], core * slice) : frame,
        cost: cost + runCost(firstLeft, slice, lastLeft, isWide),
        word: [...word, run],
      });
    }
  }
  if (found.length === 0) found.push({ word: [...turns], cost: limit - SLACK });
  found = found.filter(({ cost }) => cost <= limit);
  return found.sort((a, b) => a.cost - b.cost);
}

const AMOUNTS = ["", "", "2", "'"];

/** R with M', and the like: a face and the slice beside it going the same way. */
function wideIn(run: Run): { letter: string; amount: number; rest: Run } | null {
  const axis = axisOf(run);
  const [first, slice, last] = amountsOf(run);
  const { first: sign } = SLICES[axis];
  if (!slice) return null;
  if (first === ((-sign * slice) & 3)) return { letter: LAYERS[axis][0].toLowerCase(), amount: first, rest: runOf(axis, 0, 0, last) };
  if (last === ((sign * slice) & 3)) return { letter: LAYERS[axis][2].toLowerCase(), amount: last, rest: runOf(axis, first, 0, 0) };
  return null;
}

function spell(word: Word, wides: boolean): string {
  return word
    .flatMap((run) => {
      const wide = wides ? wideIn(run) : null;
      const layers = amountsOf(wide ? wide.rest : run).flatMap((amount, i) => (amount ? [LAYERS[axisOf(run)][i] + AMOUNTS[amount]] : []));
      return wide ? [wide.letter + AMOUNTS[wide.amount], ...layers] : layers;
    })
    .join(" ");
}

const countLayers = (word: Word) => word.reduce((sum, run) => sum + amountsOf(run).filter(Boolean).length, 0);

/** For each axis, every turn of a single layer. */
const SINGLES: Run[][] = [0, 1, 2].map((axis) =>
  [1, 2, 3].flatMap((amount) => [runOf(axis, amount, 0, 0), runOf(axis, 0, amount, 0), runOf(axis, 0, 0, amount)]),
);

/**
 * The starts of a word that end in runs `from` to `to`, with that run whole, in part, or
 * with one of its layers turned any amount.
 */
function cuts(word: Word, from: number, to: number): Word[] {
  const start = Math.max(from, 0);
  if (start >= word.length) return word.length ? [word] : [];
  const found: Word[] = start > 0 ? [word.slice(0, start)] : [];
  for (let i = start; i <= Math.min(to, word.length - 1); i++) {
    const before = word.slice(0, i);
    const axis = word[i] & 192;
    const ends = new Set<Run>(SINGLES[axisOf(word[i])]);
    // Every choice of its layers, two bits each.
    for (const mask of [63, 60, 51, 15, 48, 12, 3]) if (word[i] & mask) ends.add(axis | (word[i] & mask));
    for (const end of ends) found.push([...before, end]);
  }
  return found;
}

/** The word as a ring: turns at the end that meet those at the start are put together. */
function ring(word: Word): Word {
  let reduced = word;
  while (reduced.length > 1 && axisOf(reduced[0]) === axisOf(reduced[reduced.length - 1])) {
    const met = join([reduced[reduced.length - 1]], [reduced[0]]);
    reduced = reduced.slice(1, -1);
    if (met.length > 0) return [met[0], ...reduced];
  }
  return reduced;
}

/** Whether they could be the same ring. Quick, and only wrong by saying yes. */
function ringsMayMatch(a: Word, b: Word): boolean {
  if (a.length !== b.length) return false;
  let [sum, squares] = [0, 0];
  for (let i = 0; i < a.length; i++) {
    sum += a[i] - b[i];
    squares += a[i] * a[i] - b[i] * b[i];
  }
  return sum === 0 && squares === 0;
}

const isInsert = (word: Word) => word.length === 1 || join([word[0]], [word[word.length - 1]]).length === 0;

/**
 * Fewer moves first, and a setup counts a little more. People think of a commutator as two
 * sides that are each one move or like R D R', at least one of them a single move.
 */
function bracketCost(a: Word, b: Word, c: Word): number {
  const [sizeA, sizeB, sizeC] = [a, b, c].map(countLayers);
  const halfTurns = a.reduce((sum, run) => sum + amountsOf(run).filter((amount) => amount === 2).length, 0);
  return 1.1 * sizeA + 0.1 * halfTurns + sizeB + sizeC + (Math.min(sizeB, sizeC) > 1 ? 0.6 : 0) + (isInsert(b) && isInsert(c) ? 0 : 1.5);
}

/** In [F2, R B R' F] the last F does nothing, because it comes just before F2 or its inverse. */
function hasIdleEnd(b: Word, c: Word): boolean {
  const [endB, endC] = [b[b.length - 1], c[c.length - 1]];
  return axisOf(endB) === axisOf(endC) && (b.length === 1 || c.length === 1);
}

/** Every [A: [B, C]] that spells exactly this word, in no particular order. */
function* bracketsOf({ word, cost }: Reading): Generator<void, Bracket[]> {
  const found = new Map<string, Bracket>();
  const size = countLayers(word);
  for (const a of [[], ...cuts(word, 0, Math.ceil(word.length / 2))]) {
    const undoA = invert(a);
    const inner = join(undoA, word, a);
    const innerSize = countLayers(inner);
    if (innerSize > size || innerSize < 4) continue;
    for (const b of cuts(inner, 0, Math.ceil(inner.length * 0.75))) {
      const undoB = invert(b);
      const rest = join(undoB, inner);
      if (!ringsMayMatch(ring(rest), ring(undoB))) continue;
      const middle = (rest.length - b.length) / 2;
      for (const c of cuts(rest, Math.floor(middle) - 1, Math.ceil(middle) + 1)) {
        if (hasIdleEnd(b, c) || !sameWord(join(invert(c), rest, c), undoB)) continue;
        const total = cost + bracketCost(a, b, c);
        for (const wides of [false, true]) {
          const parts = [a, b, c].map((part) => spell(part, wides));
          const text = parts[0] ? `[${parts[0]}: [${parts[1]}, ${parts[2]}]]` : `[${parts[1]}, ${parts[2]}]`;
          const known = found.get(text);
          if (!known || known.cost > total) found.set(text, { text, cost: total, wide: /[a-z]/.test(text) });
        }
      }
    }
    yield;
  }
  return [...found.values()];
}

/** Corner commutators are seldom done with slices, so U D' in one is more likely U and D'. */
const SLICE_IN_CORNERS = 2;

/** Adds to `found` as it goes, so that stopping early still leaves the best so far. */
export function* findBrackets(turns: Word, kind: PieceKind, found: Map<string, Bracket>): Generator<void, void> {
  if (turns.length > MAX_RUNS) return;
  const searched = new Set<string>();
  // Those without wide moves first, in case the time runs out.
  for (const wides of [false, true]) {
    for (const reading of yield* readings(turns, wides)) {
      const key = reading.word.join();
      if (searched.has(key)) continue;
      searched.add(key);
      if (kind === "corner" && reading.word.some((run) => amountsOf(run)[1] > 0)) reading.cost += SLICE_IN_CORNERS;
      for (const bracket of yield* bracketsOf(reading)) {
        const known = found.get(bracket.text);
        if (!known || known.cost > bracket.cost) found.set(bracket.text, bracket);
      }
    }
  }
}
