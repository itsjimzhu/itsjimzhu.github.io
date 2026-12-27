// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "../src/app/App";

function installBluetooth(bluetooth: Partial<Bluetooth>) {
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value: bluetooth });
}

function findButton() {
  return screen.getByRole<HTMLButtonElement>("button", { name: "Find my cube" });
}

/** It is at the bottom of the Lab. */
async function openLab() {
  history.replaceState(null, "", "/#lab");
  render(<App />);
  await screen.findByRole("button", { name: "Find my cube" });
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "bluetooth");
  vi.unstubAllGlobals();
});

test("shows passing checks and the chosen cube", async () => {
  vi.stubGlobal("isSecureContext", true);
  const requestDevice = vi.fn().mockResolvedValue({ name: "GAN synthetic" });
  installBluetooth({ getAvailability: async () => true, requestDevice });
  await openLab();

  expect(screen.getByText("local")).toBeTruthy();
  expect(await screen.findAllByText(/✓ OK/)).toHaveLength(3);

  await userEvent.click(findButton());
  expect(requestDevice).toHaveBeenCalledWith({ filters: [{ namePrefix: "GAN" }] });
  expect(screen.getByRole("status", { name: "Found cube" }).textContent).toBe("Found: GAN synthetic");
});

test("says why no cube was selected", async () => {
  installBluetooth({
    getAvailability: async () => true,
    requestDevice: vi.fn().mockRejectedValue(new Error("User cancelled")),
  });
  await openLab();
  await userEvent.click(findButton());
  expect(screen.getByRole("status", { name: "Found cube" }).textContent).toBe("No cube selected: User cancelled");
});

test("reports a problem and disables the button without Web Bluetooth", async () => {
  vi.stubGlobal("isSecureContext", true);
  await openLab();
  expect(await screen.findByText("✗ Problem: Browser supports Web Bluetooth")).toBeTruthy();
  expect(screen.getByText("✗ Problem: Bluetooth adapter available")).toBeTruthy();
  expect(screen.getByText("✓ OK: Secure page (HTTPS or localhost)")).toBeTruthy();
  expect(findButton().disabled).toBe(true);
});

test("a failing availability check is a problem, not a crash", async () => {
  installBluetooth({ getAvailability: () => Promise.reject(new Error("blocked")) });
  await openLab();
  expect(await screen.findByText("✗ Problem: Bluetooth adapter available")).toBeTruthy();
});
