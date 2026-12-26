import { beforeAll, expect, test } from "vitest";
import { legalPairs } from "../src/algs/pairs";
import { checkSheet } from "../src/algs/sheet";
import { madeUpSheet } from "../src/app/library/preview/madeUp";
import { loadCube, type KPuzzle } from "../src/cube/state";
import { defaultLettering } from "./storage-helpers";

let cube: KPuzzle;
beforeAll(async () => void (cube = await loadCube()));

test.each([["corner", "UFR", 378], ["edge", "UF", 440]] as const)("the made-up %s sheet is right for every pair", (kind, buffer, count) => {
  expect(legalPairs(buffer)).toHaveLength(count);
  const result = checkSheet(cube, madeUpSheet(cube, kind), { buffer, lettering: defaultLettering() });
  if (!result.ok) throw new Error(result.message);
  const { cells, headingProblems } = result.report;
  expect(headingProblems).toEqual([]);
  expect(cells.filter((cell) => cell.result.status === "right")).toHaveLength(count);
  expect(cells.filter((cell) => cell.result.status !== "right" && cell.result.status !== "blank")).toEqual([]);
});
