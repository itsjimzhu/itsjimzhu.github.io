import { expect, test } from "vitest";
import { buildChecks } from "../src/checks";

test("all checks pass in a supported browser", () => {
  const checks = buildChecks({ secureContext: true, webBluetooth: true, bluetoothAvailable: true });
  expect(checks.every((check) => check.ok)).toBe(true);
});

test("only the missing capability is reported as a problem", () => {
  const checks = buildChecks({ secureContext: true, webBluetooth: true, bluetoothAvailable: false });
  expect(checks.filter((check) => !check.ok).map((check) => check.label)).toEqual([
    "Bluetooth adapter available",
  ]);
});