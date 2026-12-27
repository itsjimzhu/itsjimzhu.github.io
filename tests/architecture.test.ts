// Enforces the import rules in docs/ARCHITECTURE.md.
import { expect, test } from "vitest";
import lockfile from "../package-lock.json?raw";

const sources = import.meta.glob<string>("../src/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Folder: what its files may import, as other src folders or packages. */
const allowed: Record<string, string[]> = {
  cube: ["cubing"],
  algs: ["cubing", "cube"],
  device: ["cube"],
  capture: ["cube", "device"],
  training: ["device/types", "device/tracker", "storage/types", "storage/cases", "storage/order", "storage/trainer", "algs", "cube", "ts-fsrs/models/fsrs-6"],
  storage: ["algs", "cube"],
  learn: ["device/types", "device/tracker", "training/timing", "algs", "cube"],
  solves: ["device/types", "device/tracker", "training/timing", "storage/types", "algs", "cube", "cubing"],
  ui: ["app/types", "app/holdTypes", "app/libraryTypes", "app/practiceTypes", "app/addingTypes", "app/solvingTypes", "app/statisticsTypes", "capture/types", "device/types", "storage/types", "algs/hold", "algs/lettering", "algs/stickers", "algs/view", "cube", "checks", "react", "react-dom", "cubing"],
  mollerz: [],
  app: ["ui", "capture", "learn", "solves", "training", "device", "storage", "algs", "cube", "checks", "react", "react-dom", "cubing"],
};

/** The only files directly in src/, and what they may import. */
const allowedAtTop: Record<string, string[]> = {
  "main.tsx": ["app", "react", "react-dom"],
  "checks.ts": [],
};

function importsOf(source: string): string[] {
  return [...source.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)].map((match) => match[1]);
}

/** "../cube/moves" seen from src/device/types.ts becomes "cube/moves". */
function resolve(file: string, specifier: string): string {
  if (!specifier.startsWith(".")) return specifier;
  return new URL(specifier, `file:///${file}`).pathname.slice(1);
}

function violations(file: string, source: string): string[] {
  const folder = file.split("/")[0];
  const rules = file.includes("/") ? allowed[folder] : allowedAtTop[file];
  if (!rules) return [`${file}: put it in a folder, or add ${folder} to the import rules`];
  const extra = file === "device/bluetooth.ts" ? ["smartcube-web-bluetooth"] : [];
  return importsOf(source)
    .map((specifier) => resolve(file, specifier))
    .filter((target) => ![folder, ...rules, ...extra].some((ok) => target === ok || target.startsWith(`${ok}/`)))
    .map((target) => `${file} must not import ${target}`);
}

test("each folder only imports what it may", () => {
  const files = Object.entries(sources).map(([path, source]) => [path.replace("../src/", ""), source]);
  expect(files.length).toBeGreaterThan(7);
  expect(files.flatMap(([file, source]) => violations(file, source))).toEqual([]);
});

test("the rules catch the imports they are meant to", () => {
  expect(violations("cube/x.ts", 'import { useState } from "react";')).toHaveLength(1);
  expect(violations("device/types.ts", 'import type { A } from "smartcube-web-bluetooth";')).toHaveLength(1);
  expect(violations("device/bluetooth.ts", 'import { a } from "smartcube-web-bluetooth";')).toEqual([]);
  expect(violations("algs/x.ts", 'import type { A } from "../device/types";')).toHaveLength(1);
  expect(violations("algs/x.ts", 'import { loadCube } from "../cube/state";')).toEqual([]);
  expect(violations("training/x.ts", 'import { track } from "../device/tracker";')).toEqual([]);
  expect(violations("training/x.ts", 'import { a } from "../device/bluetooth";')).toHaveLength(1);
  expect(violations("training/x.ts", 'import type { A } from "../storage/types";')).toEqual([]);
  expect(violations("training/x.ts", 'import { a } from "../storage/database";')).toHaveLength(1);
  expect(violations("storage/x.ts", 'import { a } from "../training/settings";')).toHaveLength(1);
  expect(violations("training/x.ts", 'import type { KPuzzle } from "cubing/kpuzzle";')).toHaveLength(1);
  expect(violations("storage/x.ts", 'import type { A } from "../device/types";')).toHaveLength(1);
  expect(violations("storage/x.ts", 'import { parseAlg } from "../algs/notation";')).toEqual([]);
  expect(violations("learn/x.ts", 'import { track } from "../device/tracker";')).toEqual([]);
  expect(violations("learn/x.ts", 'import { timeMoves } from "../training/timing";')).toEqual([]);
  expect(violations("learn/x.ts", 'import { step } from "../training/session";')).toHaveLength(1);
  expect(violations("learn/x.ts", 'import type { A } from "../storage/types";')).toHaveLength(1);
  expect(violations("learn/x.ts", 'import { a } from "../device/bluetooth";')).toHaveLength(1);
  expect(violations("ui/x.tsx", 'import { a } from "../device/bluetooth";')).toHaveLength(1);
  expect(violations("ui/x.tsx", 'import { a } from "../algs/view";')).toEqual([]);
  expect(violations("ui/x.tsx", 'import { a } from "../algs/effect";')).toHaveLength(1);
  expect(violations("ui/x.tsx", 'import { a } from "../app/hold";')).toHaveLength(1);
  expect(violations("capture/x.ts", 'const a = await import("../ui/x");')).toHaveLength(1);
  expect(violations("device/replay.ts", 'import type { A } from "../capture/types";')).toHaveLength(1);
  expect(violations("capture/replay.ts", 'import type { A } from "../device/types";')).toEqual([]);
  expect(violations("app/x.ts", 'import type { KPuzzle } from "cubing/kpuzzle";')).toEqual([]);
  expect(violations("main.tsx", 'import { a } from "smartcube-web-bluetooth";')).toHaveLength(1);
  expect(violations("app/x.tsx", 'import { a } from "../mollerz/members";')).toHaveLength(1);
  expect(violations("mollerz/x.ts", 'import { a } from "../cube/moves";')).toHaveLength(1);
  expect(violations("mollerz/x.ts", 'import a from "./members.json";')).toEqual([]);
  expect(violations("x.ts", "export const x = 1;")).toHaveLength(1);
});

test("no dependency is locked to an ssh address", () => {
  // `npm install` rewrites the Bluetooth library's address to git+ssh. Change it back:
  //   sed -i 's#git+ssh://git@github.com/#git+https://github.com/#' package-lock.json
  expect(lockfile.match(/"[^"]*ssh:[^"]*"/g)).toBeNull();
  expect(lockfile).toContain("git+https://github.com/poliva/smartcube-web-bluetooth.git#");
});
