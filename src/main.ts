import { buildChecks } from "./checks";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element #${id}`);
  return found as T;
}

const result = element<HTMLParagraphElement>("result");
const scan = element<HTMLButtonElement>("scan");

async function showChecks(): Promise<void> {
  const webBluetooth = "bluetooth" in navigator;
  const checks = buildChecks({
    secureContext: window.isSecureContext,
    webBluetooth,
    bluetoothAvailable: webBluetooth && (await navigator.bluetooth.getAvailability()),
  });
  element("checks").replaceChildren(
    ...checks.map(({ label, ok }) => {
      const item = document.createElement("li");
      item.dataset.ok = String(ok);
      item.textContent = `${ok ? "✓ OK" : "✗ Problem"}: ${label}`;
      return item;
    }),
  );
  scan.disabled = !webBluetooth;
}

// Only opens the browser's device chooser. It does not connect to the cube yet.
scan.addEventListener("click", async () => {
  try {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: "GAN" }],
    });
    result.textContent = `Found: ${device.name ?? "unnamed device"}`;
  } catch (error) {
    result.textContent = `No cube selected: ${error instanceof Error ? error.message : String(error)}`;
  }
});

element("build").textContent = import.meta.env.VITE_BUILD_SHA?.slice(0, 7) ?? "local";
void showChecks();