// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { FACES } from "../src/cube/moves";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import { CubePicture } from "../src/ui/cube/CubePicture";
import { COLOURS } from "../src/ui/library/colours";
import { picture } from "./picture-kit";

const { readFileSync } = await vi.importActual<{ readFileSync(path: string, encoding: "utf8"): string }>("node:fs");
const css = readFileSync("src/ui/cube/cube.css", "utf8");

afterEach(cleanup);
const HIS = { top: "U", front: "L" } as const;

test("no letters on the stickers, but a description by colour and place for screen readers", () => {
  render(<CubePicture facelets={SOLVED_FACELETS} hold={HIS} />);
  const image = screen.getByRole("img");
  expect(image.textContent).toBe("");
  const three = (colour: string) => Array(3).fill(Array(3).fill(colour).join(" ")).join(", ");
  expect(image.getAttribute("aria-label")).toBe(
    `Cube stickers. Up: ${three("white")}. Right: ${three("green")}. Front: ${three("orange")}. ` +
      `Down: ${three("yellow")}. Left: ${three("blue")}. Back: ${three("red")}`,
  );
});

test("without a state only the centres are coloured, in the hold", () => {
  render(<CubePicture facelets={null} hold={HIS} />);
  // Up, right, front, down, left and back.
  expect(picture()).toBe("UFLDBR");
  expect(screen.getByRole("img", { name: "Blank cube, white on top and orange in front" }).dataset.blank).toBe("true");
});

test("before the hold is known nothing is coloured", () => {
  render(<CubePicture facelets={SOLVED_FACELETS} hold={null} />);
  expect(picture()).toBe("");
  expect(screen.getByRole("img", { name: "Blank cube" })).toBeTruthy();
});

/** Normal sight, and red-green colour blindness at its strongest: Machado and others, 2009, on linear RGB. */
const SIGHT = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};

const linear = (face: string) => {
  const hex = css.match(new RegExp(`--sticker-${face}: #([0-9a-f]{6});`))![1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
};
/** OKLab, times 100: how different two colours look, in brightness and hue together. */
function oklab([r, g, b]: number[]): number[] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s].map((v) => v * 100);
}

/**
 * The owner chose vivid colours, as on his cube, over the largest difference in brightness. These
 * limits are what is left of that. In red-green colour blindness the closest are green and yellow
 * or green and orange, so do not let green come nearer to those two.
 */
test.each<[keyof typeof SIGHT, number, number, number, number]>([
  // Sight, then the least contrast of red and orange, green and blue, and green and red, and the least distance of any two.
  ["normal", 1.9, 3.3, 2.9, 17],
  ["protan", 2.3, 2.8, 4.8, 6.8],
  ["deutan", 1.75, 3, 2.2, 8.7],
])("sticker colours can be told apart, %s", (sight, redOrange, greenBlue, greenRed, least) => {
  const seen = (face: string) => SIGHT[sight].map((row) => Math.min(1, Math.max(0, row.reduce((sum, m, i) => sum + m * linear(face)[i], 0))));
  const contrast = (a: string, b: string) => {
    const [high, low] = [a, b].map((face) => seen(face).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)).sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };
  const apart = (a: string, b: string) => Math.hypot(...oklab(seen(a)).map((v, i) => v - oklab(seen(b))[i]));
  expect(contrast("R", "L"), "red and orange").toBeGreaterThan(redOrange);
  expect(contrast("F", "B"), "green and blue").toBeGreaterThan(greenBlue);
  expect(contrast("F", "R"), "green and red").toBeGreaterThan(greenRed);
  for (const a of FACES) for (const b of FACES) if (a < b) expect(apart(a, b), `${COLOURS[a]} and ${COLOURS[b]}`).toBeGreaterThan(least);
});

test("the colours are vivid", () => {
  for (const face of ["R", "F", "D", "L", "B"]) {
    const [, a, b] = oklab(linear(face));
    // The darkened ones before these had 14 to 19.
    expect(Math.hypot(a, b), COLOURS[face as "R"]).toBeGreaterThan(18.5);
  }
});
