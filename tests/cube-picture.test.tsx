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

test.each(Object.keys(SIGHT) as (keyof typeof SIGHT)[])("sticker colours differ in brightness, %s", (sight) => {
  const brightness = (face: string) => {
    const hex = css.match(new RegExp(`--sticker-${face}: #([0-9a-f]{6});`))![1];
    const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const seen = SIGHT[sight].map((row) => Math.min(1, Math.max(0, row.reduce((sum, m, i) => sum + m * rgb[i], 0))));
    return 0.2126 * seen[0] + 0.7152 * seen[1] + 0.0722 * seen[2];
  };
  const contrast = (a: string, b: string) => {
    const [high, low] = [brightness(a), brightness(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };
  expect(contrast("R", "L"), "red and orange").toBeGreaterThan(3.5);
  expect(contrast("F", "B"), "green and blue").toBeGreaterThan(2.3);
  expect(contrast("F", "R"), "green and red").toBeGreaterThan(1.6);
  for (const a of FACES) for (const b of FACES) if (a < b) expect(contrast(a, b), `${COLOURS[a]} and ${COLOURS[b]}`).toBeGreaterThan(1.27);
});
