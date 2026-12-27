// Turning the cube to choose the solving orientation, without a screen.
import { expect, test } from "vitest";
import { HOLDS, type Hold } from "../src/algs/hold";
import { ChoosingMotion } from "../src/ui/cube/motion";

/** As Cube3D does it: another hold is given back at once. */
function choosing(start: Hold) {
  const it = { hold: start, motion: null as unknown as ChoosingMotion };
  it.motion = new ChoosingMotion(start, (hold) => {
    it.hold = hold;
    it.motion.setHold(hold);
  });
  return it;
}
/** 0.8 degrees for each pixel, so a little less than a quarter of a turn. */
const QUARTER = 100;

test.each<[string, number, number, Hold]>([
  ["left", -QUARTER, 0, { top: "U", front: "R" }],
  ["right", QUARTER, 0, { top: "U", front: "L" }],
  ["up", 0, -QUARTER, { top: "F", front: "D" }],
  ["down", 0, QUARTER, { top: "B", front: "U" }],
  ["a little", 40, -20, { top: "U", front: "F" }],
])("dragged %s from white on top and green in front, it settles in the nearest one", (_, x, y, wanted) => {
  const it = choosing({ top: "U", front: "F" });
  for (let i = 0; i < 10; i++) it.motion.drag(x / 10, y / 10);
  expect(it.hold).toEqual(wanted);
  expect(it.motion.turned(0).degrees).not.toBeCloseTo(0);
  it.motion.drop();
  it.motion.turned(1000);
  expect(it.motion.moving()).toBe(true);
  // A whole turn is as good as none.
  expect(Math.sin((it.motion.turned(2000).degrees * Math.PI) / 360)).toBeCloseTo(0);
  expect(it.motion.moving()).toBe(false);
});

test("every one of the 24 can be reached by dragging", () => {
  // From each one that was reached, a drag to the right and one down.
  const reached: Hold[] = [{ top: "U", front: "L" }];
  for (const from of reached) {
    for (const [x, y] of [[QUARTER, 0], [0, QUARTER]]) {
      const it = choosing(from);
      it.motion.drag(x, y);
      if (!reached.some(({ top, front }) => top === it.hold.top && front === it.hold.front)) reached.push(it.hold);
    }
  }
  expect(reached).toHaveLength(HOLDS.length);
});
