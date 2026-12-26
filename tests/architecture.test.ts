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
  device: ["cube"],
  capture: ["cube", "device"],
  ui: ["app/types", "capture/types", "device/types", "cube", "checks", "react", "cubing"],
  app: ["ui", "capture", "device", "cube", "react"],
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
  const rules = allowed[folder];
  if (!rules) return [`${file}: add ${folder}/ to the import rules`];
  const extra = file === "device/bluetooth.ts" ? ["smartcube-web-bluetooth"] : [];
  return importsOf(source)
    .map((specifier) => resolve(file, specifier))
    .filter((target) => ![folder, ...rules, ...extra].some((ok) => target === ok || target.startsWith(`${ok}/`)))
    .map((target) => `${file} must not import ${target}`);
}

test("each folder only imports what it may", () => {
  const files = Object.entries(sources).map(([path, source]) => [path.replace("../src/", ""), source]);
  const inFolders = files.filter(([file]) => file.includes("/"));
  expect(inFolders.length).toBeGreaterThan(5);
  expect(inFolders.flatMap(([file, source]) => violations(file, source))).toEqual([]);
});

test("the rules catch the imports they are meant to", () => {
  expect(violations("cube/x.ts", 'import { useState } from "react";')).toHaveLength(1);
  expect(violations("device/types.ts", 'import type { A } from "smartcube-web-bluetooth";')).toHaveLength(1);
  expect(violations("device/bluetooth.ts", 'import { a } from "smartcube-web-bluetooth";')).toEqual([]);
  expect(violations("ui/x.tsx", 'import { a } from "../device/bluetooth";')).toHaveLength(1);
  expect(violations("capture/x.ts", 'const a = await import("../ui/x");')).toHaveLength(1);
});

test("no dependency is locked to an ssh address", () => {
  // `npm install` rewrites the Bluetooth library's address to git+ssh. Change it back:
  //   sed -i 's#git+ssh://git@github.com/#git+https://github.com/#' package-lock.json
  expect(lockfile.match(/"[^"]*ssh:[^"]*"/g)).toBeNull();
  expect(lockfile).toContain("git+https://github.com/poliva/smartcube-web-bluetooth.git#");
});
