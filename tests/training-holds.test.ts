import { expect, test } from "vitest";
import { likelyHold, type Misfit } from "../src/training/holds";
import { WHITE_GREEN } from "./training-helpers";

const OTHER = { top: "D", front: "B" } as const;
const misfit = (name: string, noPair: boolean, holds: Misfit["holds"] = [WHITE_GREEN]): Misfit => ({ name, noPair, holds });

test("another hold is likely after three wrong ones in a row that only it makes right", () => {
  expect(likelyHold([misfit("a", true), misfit("a", true), misfit("a", false)])).toEqual(WHITE_GREEN);
  expect(likelyHold([misfit("a", true), misfit("b", true)])).toBeNull();
  expect(likelyHold([misfit("a", true), misfit("b", true), misfit("c", true, [])])).toBeNull();
  // Only the last three count.
  expect(likelyHold([misfit("a", true, [OTHER]), misfit("b", true), misfit("c", true), misfit("d", true)])).toEqual(WHITE_GREEN);
});

test("while two holds make them all right, neither is said", () => {
  const both = [WHITE_GREEN, OTHER];
  expect(likelyHold([misfit("a", true, both), misfit("b", true, both), misfit("c", true, both)])).toBeNull();
  expect(likelyHold([misfit("a", true, both), misfit("b", true, both), misfit("c", true, [OTHER])])).toEqual(OTHER);
});

test("the same mistake with one case again and again is no sign, if each time it was some pair", () => {
  expect(likelyHold([misfit("a", false), misfit("a", false), misfit("a", false)])).toBeNull();
  expect(likelyHold([misfit("a", false), misfit("b", false), misfit("a", false)])).toBeNull();
  expect(likelyHold([misfit("a", false), misfit("b", false), misfit("c", false)])).toEqual(WHITE_GREEN);
});
