/** Comparing lists of turns, whatever the order of opposite faces, and leaving out turns that cancel. */
import { frameOf, type Hold } from "../algs/hold";
import { FACES as PLACES, type QuarterTurn } from "../cube/moves";

/** Opposite faces are next to each other. */
const FACES = "UDRLFB";

/**
 * Whether these turns cancel out one by one. So if they begin with a mistake, the rest of
 * them is that mistake backwards. The order of turns of opposite faces does not matter, nor
 * the direction of a half turn, nor further turns that cancel out. Turns that lead back in
 * some other way, such as another algorithm for the inverse, do not count.
 */
export const cancelOut = (moves: readonly QuarterTurn[]): boolean => stepsOf(moves).length === 0;

/** The same text for the same turns, compared in that way. */
export const turnsKey = (moves: readonly QuarterTurn[]): string => stepsOf(moves).map(({ axis, quarters }) => `${axis}${quarters.join("")}`).join(" ");

/** Turns by colour, as the cube reports them, to turns by place in this hold. */
export function byPlace(moves: readonly QuarterTurn[], hold: Hold): QuarterTurn[] {
  const frame = frameOf(hold);
  return moves.map((move) => (PLACES.find((place) => frame[place] === move[0])! + move.slice(1)) as QuarterTurn);
}

function stepsOf(moves: readonly QuarterTurn[]) {
  // Each step is all the turns in a row about one axis, as quarter turns of its two faces.
  const steps: { axis: number; quarters: [number, number] }[] = [];
  for (const move of moves) {
    const face = FACES.indexOf(move[0]);
    const axis = face >> 1;
    if (steps.at(-1)?.axis !== axis) steps.push({ axis, quarters: [0, 0] });
    const { quarters } = steps.at(-1)!;
    quarters[face & 1] = (quarters[face & 1] + (move.endsWith("'") ? 3 : 1)) % 4;
    if (quarters[0] === 0 && quarters[1] === 0) steps.pop();
  }
  return steps;
}
