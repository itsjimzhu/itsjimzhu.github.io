// How the cube looks, and what its turns are called, in each of the 24 ways to hold it.
import { expect, test } from "vitest";
import { HOLDS } from "../src/algs/hold";
import { stickersAsHeld, turnAsHeld, turnAsReported } from "../src/algs/view";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import { FACES, type Face, type QuarterTurn } from "../src/cube/moves";
import { applyMove, loadCube, solvedState, toFacelets } from "../src/cube/state";
import { colourName, random } from "./algs-helpers";
import { draw, drawHeld, reallyTurned } from "./picture-kit";

const cube = await loadCube();
const TURNS = FACES.flatMap((face): QuarterTurn[] => [face, `${face}'`]);

test("there are 24 holds, and each solved cube has its own centres", () => {
  expect(HOLDS).toHaveLength(24);
  expect(new Set(HOLDS.map((hold) => stickersAsHeld(SOLVED_FACELETS, hold).join(""))).size).toBe(24);
});

test.each(HOLDS)("$top on top, $front in front: the picture and the names are those of a cube really turned that way", (hold) => {
  const next = random(FACES.indexOf(hold.top) * 6 + FACES.indexOf(hold.front) + 1);
  for (let round = 0; round < 5; round++) {
    // One cube is followed by colour, as the app does it. The other is really turned, then its outer faces by place.
    let followed = solvedState(cube);
    let held = reallyTurned(followed, hold);
    for (let i = 0; i < 40; i++) {
      const reported = TURNS[Math.floor(next() * TURNS.length)];
      const named = turnAsHeld(reported, hold);
      followed = applyMove(followed, reported);
      held = held.applyMove(named);
      expect(stickersAsHeld(toFacelets(followed), hold).join("")).toBe(draw(held));
      expect(turnAsReported(named, hold)).toBe(reported);
      expect(colourName(named[0], hold.top, hold.front)).toBe(reported[0]);
    }
    expect(drawHeld(cube, toFacelets(followed), hold)).toBe(draw(held));
  }
});

test("white on top and green in front is the cube's own frame", () => {
  const facelets = toFacelets(solvedState(cube).applyMove("R").applyMove("U"));
  expect(stickersAsHeld(facelets, { top: "U", front: "F" }).join("")).toBe(facelets);
  expect(TURNS.map((turn) => turnAsHeld(turn, { top: "U", front: "F" }))).toEqual(TURNS);
});

test("in the owner's hold the orange face is F, though the cube calls it L", () => {
  const hold = { top: "U", front: "L" } as const;
  expect(turnAsHeld("L", hold)).toBe("F");
  expect(turnAsHeld("L'", hold)).toBe("F'");
  const front = stickersAsHeld(SOLVED_FACELETS, hold).slice(18, 27);
  expect(new Set<Face>(front)).toEqual(new Set(["L"]));
});
