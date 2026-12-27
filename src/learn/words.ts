/**
 * Sequences of turns in a form where equal means the same turns, whatever the notation.
 *
 * Layers that turn about one axis do not disturb each other, so R L' and L' R are the
 * same. A word is therefore a list of runs: all the turning about one axis until another
 * axis turns. Each run is a number holding the axis and how far each of its three layers
 * went, 0 to 3 quarter turns. Turns that cancel out are gone, and R2 is the same as R2'.
 *
 * Faces are places as the person holds the cube, not colours.
 */
import { FACES, type Face, type QuarterTurn } from "../cube/moves";
import { frameOf, type Hold } from "../algs/hold";

/** Bits: axis in 6 and 7, then two each for the first face, the slice and the other face. */
export type Run = number;
export type Word = readonly Run[];

export const AXES = ["x", "y", "z"] as const;
/** The three layers of each axis, in the order of the bits. */
export const LAYERS = ["RML", "UED", "FSB"] as const;

export const axisOf = (run: Run): number => run >> 6;
export const amountsOf = (run: Run): [number, number, number] => [(run >> 4) & 3, (run >> 2) & 3, run & 3];
export const runOf = (axis: number, first: number, slice: number, last: number): Run =>
  (axis << 6) | ((first & 3) << 4) | ((slice & 3) << 2) | (last & 3);

const NEGATED = Array.from({ length: 64 }, (_, layers) => {
  const [first, slice, last] = amountsOf(layers);
  return runOf(0, -first, -slice, -last);
});

export function invert(word: Word): Run[] {
  const inverse = new Array<Run>(word.length);
  for (let i = 0; i < word.length; i++) {
    const run = word[word.length - 1 - i];
    inverse[i] = (run & 192) | NEGATED[run & 63];
  }
  return inverse;
}

/** One word after another, with turns that now meet put together. */
export function join(...words: Word[]): Run[] {
  const joined: Run[] = [];
  for (const word of words) {
    for (const run of word) {
      const before = joined[joined.length - 1];
      if (before === undefined || before >> 6 !== run >> 6) {
        joined.push(run);
        continue;
      }
      // Adds each layer without carrying into the next.
      const layers = (((before & 51) + (run & 51)) & 51) | (((before & 12) + (run & 12)) & 12);
      if (layers === 0) joined.pop();
      else joined[joined.length - 1] = (run & 192) | layers;
    }
  }
  return joined;
}

export function sameWord(a: Word, b: Word): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const TURN_RUNS = new Map<QuarterTurn, Run>();
LAYERS.forEach((layers, axis) => {
  const [first, , last] = layers as unknown as Face[];
  TURN_RUNS.set(first, runOf(axis, 1, 0, 0)).set(`${first}'`, runOf(axis, 3, 0, 0));
  TURN_RUNS.set(last, runOf(axis, 0, 0, 1)).set(`${last}'`, runOf(axis, 0, 0, 3));
});

/** Turns by colour, as the cube reports them, to turns by place in this hold. */
export function heldTurns(turns: readonly QuarterTurn[], hold: Hold): QuarterTurn[] {
  const frame = frameOf(hold);
  const placeOf = new Map(FACES.map((place) => [frame[place], place]));
  return turns.map((turn) => (placeOf.get(turn[0] as Face)! + turn.slice(1)) as QuarterTurn);
}

/** For turns by place. */
export const wordOf = (turns: readonly QuarterTurn[]): Run[] => join(turns.map((turn) => TURN_RUNS.get(turn)!));

/** How many quarter turns it takes, counting a slice as two and never turning one face three times. */
export function quarterTurns(word: Word): number {
  const quarters = [0, 1, 2, 1];
  return word.reduce((total, run) => {
    const [first, slice, last] = amountsOf(run);
    return total + quarters[first] + 2 * quarters[slice] + quarters[last];
  }, 0);
}
