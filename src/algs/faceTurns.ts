/**
 * The quarter turns a smart cube reports for an algorithm. Its sensors turn with the
 * core, so M arrives as R and L', a wide move as the opposite face, and a rotation as
 * nothing. After M, r or x the core has turned, so later moves turn other centres.
 */
import type { Face, QuarterTurn } from "../cube/moves";
import { frameOf, holdOf, rotateFrame, type Axis, type Hold } from "./hold";
import type { ParsedAlg } from "./notation";

/** Each move as outer turns, followed by a rotation of the core. */
const PARTS: Record<string, { turns: [Face, 1 | -1][]; core?: [Axis, 1 | -1] }> = {
  U: { turns: [["U", 1]] },
  R: { turns: [["R", 1]] },
  F: { turns: [["F", 1]] },
  D: { turns: [["D", 1]] },
  L: { turns: [["L", 1]] },
  B: { turns: [["B", 1]] },
  u: { turns: [["D", 1]], core: ["y", 1] },
  r: { turns: [["L", 1]], core: ["x", 1] },
  f: { turns: [["B", 1]], core: ["z", 1] },
  d: { turns: [["U", 1]], core: ["y", -1] },
  l: { turns: [["R", 1]], core: ["x", -1] },
  b: { turns: [["F", 1]], core: ["z", -1] },
  M: { turns: [["R", 1], ["L", -1]], core: ["x", -1] },
  E: { turns: [["U", 1], ["D", -1]], core: ["y", -1] },
  S: { turns: [["F", -1], ["B", 1]], core: ["z", 1] },
  x: { turns: [], core: ["x", 1] },
  y: { turns: [], core: ["y", 1] },
  z: { turns: [], core: ["z", 1] },
};

export interface FaceTurns {
  /**
   * One list for each move that turns something. A slice's two faces may be reported
   * in any order, so only the order of the lists is certain. A half turn is two
   * quarter turns in the direction written, though a person may turn it either way.
   */
  moves: QuarterTurn[][];
  /** The hold afterwards. It differs from the start if the algorithm moves the centres. */
  endHold: Hold;
}

export function toFaceTurns(alg: ParsedAlg, hold: Hold): FaceTurns {
  let frame = frameOf(hold);
  const moves: QuarterTurn[][] = [];
  for (const { family, amount } of alg.moves) {
    const { turns, core } = PARTS[family];
    if (turns.length) {
      moves.push(
        turns.flatMap(([place, direction]) => {
          const turn: QuarterTurn = direction * amount > 0 ? frame[place] : `${frame[place]}'`;
          return Array<QuarterTurn>(Math.abs(amount)).fill(turn);
        }),
      );
    }
    if (core) frame = rotateFrame(frame, core[0], core[1] * amount);
  }
  return { moves, endHold: holdOf(frame) };
}
