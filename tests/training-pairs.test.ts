// Every pair, with made-up algorithms, from random scrambled states in several holds.
import { describe, expect, test } from "vitest";
import type { Hold } from "../src/algs/hold";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState, toFacelets } from "../src/cube/state";
import { inverseCase, pairOfCase } from "../src/training/cases";
import { random, scramble } from "./algs-helpers";
import { afterPair, madeUpAlgs, Rig, turnsOf, undo, WHITE_GREEN } from "./training-helpers";

const cube = await loadCube();
const SOME_HOLDS: Hold[] = [WHITE_GREEN, { top: "D", front: "F" }, { top: "F", front: "R" }, { top: "L", front: "B" }];
/** Each twists two corners, or flips two edges, and moves nothing. */
const TWISTS = ["(R' D' R D)2 U (D' R' D R)2 U'", "(M' U)4 (M U)4"];
const FACE_TURNS: QuarterTurn[] = ["U", "R", "F", "D", "L", "B", "U'", "R'", "F'", "D'", "L'", "B'"];

/**
 * With one more turn somewhere, so that the pair is never done on the way. A turn after
 * the pair is complete does not make it wrong: it was already accepted.
 */
function withExtraTurn(moves: readonly QuarterTurn[], next: () => number): QuarterTurn[] {
  const solved = solvedState(cube);
  const wanted = toFacelets(applyMoves(solved, moves));
  for (;;) {
    const at = Math.floor(next() * moves.length);
    const turns = [...moves.slice(0, at), FACE_TURNS[Math.floor(next() * 12)], ...moves.slice(at)];
    if (turns.every((_, i) => toFacelets(applyMoves(solved, turns.slice(0, i + 1))) !== wanted)) return turns;
  }
}

describe.each([["UFR", 378], ["UF", 440]] as const)("every pair from %s", (buffer, total) => {
  const algs = madeUpAlgs(cube, buffer);

  test.each(SOME_HOLDS)("held with $top on top and $front in front", (hold) => {
    const next = random(total);
    let [accepted, inverses, twisted, extra] = [0, 0, 0, 0];
    for (const [name, text] of algs) {
      const pair = pairOfCase(name);
      const moves = turnsOf(text, hold);
      const attempt = (turns: readonly QuarterTurn[]) => {
        const rig = Rig.started(cube, { cases: [name], settings: { hold }, start: scramble(cube, next), seed: total });
        const start = rig.truth;
        rig.turn(turns, 60);
        // With one case, another pair is only named after the longer pause.
        rig.wait(1600);
        return { rig, start, end: toFacelets(rig.truth), wanted: toFacelets(afterPair(cube, start, pair, hold)) };
      };

      const right = attempt(moves);
      expect(right.end, name).toBe(right.wanted);
      expect(right.rig.settled.map(({ record }) => [record.outcome, record.done, record.recovered]), name).toEqual([["correct", name, false]]);
      right.rig.act("skip");
      expect(right.rig.ended[1].record.startFacelets, name).toBe(right.wanted);
      accepted++;

      const inverse = attempt(undo(moves));
      expect(inverse.rig.ended.map(({ record }) => [record.outcome, record.done]), name).toEqual([["incorrect", inverseCase(name)]]);
      inverses++;

      // The twist comes first: after it, the state would already have been right once.
      const twist = attempt([...turnsOf(TWISTS[twisted % 2], hold), ...moves]);
      expect(twist.end).not.toBe(twist.wanted);
      // Twisting the pair's own pieces makes it another pair. Otherwise it is none.
      const wrong = twist.rig.ended.map(({ record }) => record);
      if (wrong.length === 0) expect(twist.rig.view.did, name).toBe("other");
      else expect([wrong.length, wrong[0].outcome, wrong[0].done === name], name).toEqual([1, "incorrect", false]);
      twisted++;

      const more = attempt(withExtraTurn(moves, next));
      expect(more.end).not.toBe(more.wanted);
      expect(more.rig.ended.filter(({ record }) => record.outcome === "correct"), name).toEqual([]);
      extra++;
    }
    expect([accepted, inverses, twisted, extra]).toEqual([total, total, total, total]);
  }, 60_000);
});

test("the twists move nothing", () => {
  const start = scramble(cube, random(1));
  for (const text of TWISTS) {
    const { EDGES, CORNERS } = applyMoves(start, turnsOf(text)).patternData;
    expect([EDGES.pieces, CORNERS.pieces]).toEqual([start.patternData.EDGES.pieces, start.patternData.CORNERS.pieces]);
    expect([EDGES.orientation, CORNERS.orientation]).not.toEqual([start.patternData.EDGES.orientation, start.patternData.CORNERS.orientation]);
  }
});
