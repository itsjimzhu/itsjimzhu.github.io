import { expect, test } from "vitest";
import type { QuarterTurn } from "../src/cube/moves";
import { cancelOut } from "../src/training/undo";
import { undo } from "./training-helpers";

const turns = (text: string) => text.split(" ") as QuarterTurn[];
const MISTAKE = turns("R L' U U F D B' B' R'");

test("a mistake and the same turns backwards cancel out", () => {
  expect(cancelOut([])).toBe(true);
  for (const back of [
    undo(MISTAKE),
    // Both halves of a slice the other way round, and half turns in the other direction.
    turns("R B' B' D' F' U U R' L"),
    // Further turns that cancel out: at once, around others, and four the same way.
    turns("R B B F L R R' L' F' D' F' U' D D' U' L D D D D R'"),
  ]) {
    expect(cancelOut([...MISTAKE, ...back]), back.join(" ")).toBe(true);
  }
});

test("other turns do not, even if they lead back too", () => {
  const nothing = Array.from({ length: 6 }, () => turns("R U R' U'")).flat();
  for (const back of [[], undo(MISTAKE).slice(1), undo(MISTAKE).slice(0, -1), MISTAKE, [...nothing, ...undo(MISTAKE)], turns("R B B D' F' U' R' L")]) {
    expect(cancelOut([...MISTAKE, ...back]), back.join(" ")).toBe(false);
  }
  expect(cancelOut(turns("R R"))).toBe(false);
  // U and D share an axis, but are not the same face.
  expect(cancelOut(turns("U D'"))).toBe(false);
});
