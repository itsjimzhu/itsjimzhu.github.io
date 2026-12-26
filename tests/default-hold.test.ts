// The owner's hold: white on top and orange in front. The algorithms are made up.
import { expect, test } from "vitest";
import { frameOf } from "../src/algs/hold";
import { pairBetween } from "../src/algs/pairs";
import { FACES, type Face } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState } from "../src/cube/state";
import { DEFAULT_SETTINGS as SAVED_DEFAULTS } from "../src/storage/settings";
import { pairOfCase } from "../src/training/cases";
import { DEFAULT_SETTINGS } from "../src/training/settings";
import { COLOURS } from "../src/ui/library/colours";
import { madeUpAlgs, Rig, turnsOf, WHITE_GREEN } from "./training-helpers";

const cube = await loadCube();

test("orange is L when white is U and green is F, so white on top and orange in front is U and L", () => {
  // As for the gyro in src/device/types.ts: red is x, blue is y and white is z, right-handed.
  const directions: Record<string, number[]> = {
    Red: [1, 0, 0], Orange: [-1, 0, 0], Blue: [0, 1, 0], Green: [0, -1, 0], White: [0, 0, 1], Yellow: [0, 0, -1],
  };
  const [up, front] = [directions.White, directions.Green];
  const right = [up[1] * front[2] - up[2] * front[1], up[2] * front[0] - up[0] * front[2], up[0] * front[1] - up[1] * front[0]];
  const minus = (v: number[]) => v.map((x) => 0 - x);
  const colourAt = (v: number[]) => Object.keys(directions).find((name) => directions[name].join() === v.join());
  const places: Record<Face, number[]> = { U: up, F: front, R: right, D: minus(up), B: minus(front), L: minus(right) };
  expect(Object.fromEntries(FACES.map((face) => [face, colourAt(places[face])]))).toEqual(COLOURS);
  expect(COLOURS.L).toBe("Orange");
  expect(DEFAULT_SETTINGS.hold).toEqual({ top: "U", front: "L" });
  expect(SAVED_DEFAULTS.hold).toEqual(DEFAULT_SETTINGS.hold);
  // Green is then on the right, red at the back and blue on the left.
  expect(frameOf(DEFAULT_SETTINGS.hold)).toEqual({ U: "U", D: "D", F: "L", R: "F", B: "R", L: "B" });
});

test.each(["UFR", "UF"] as const)("every right algorithm from %s is named right in it, and as another pair or none in the old hold", (buffer) => {
  const start = solvedState(cube);
  let none = 0;
  const algs = madeUpAlgs(cube, buffer);
  for (const [name, alg] of algs) {
    const end = applyMoves(start, turnsOf(alg, { top: "U", front: "L" }));
    const pair = pairOfCase(name);
    expect(pairBetween(cube, start, end, buffer, DEFAULT_SETTINGS.hold)).toEqual(pair);
    const old = pairBetween(cube, start, end, buffer, WHITE_GREEN);
    expect(old).not.toEqual(pair);
    if (!old) none++;
  }
  expect(none).toBeGreaterThan(0);
  expect(none).toBeLessThan(algs.size);
});

test("the trainer judges it right with the default settings, and not in the old hold", () => {
  const algs = [...madeUpAlgs(cube, "UFR")].filter((_, i) => i % 40 === 0);
  const outcome = (name: string, alg: string, hold = DEFAULT_SETTINGS.hold) => {
    const rig = Rig.started(cube, { cases: [name], settings: { hold } });
    rig.turn(turnsOf(alg, { top: "U", front: "L" }));
    rig.wait(3000);
    return rig.settled[0]?.record;
  };
  for (const [name, alg] of algs) {
    expect(outcome(name, alg)).toMatchObject({ outcome: "correct", done: name });
    const old = outcome(name, alg, WHITE_GREEN);
    // Another pair is called incorrect, and what is no pair stays open.
    if (old) expect(old.outcome).toBe("incorrect");
    expect(old?.done).not.toBe(name);
  }
});
