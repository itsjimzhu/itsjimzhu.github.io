import { useEffect, useState } from "react";
import { buildChecks, type Check } from "../checks";

const BUILD = import.meta.env.VITE_BUILD_SHA?.slice(0, 7) ?? "local";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function runChecks(): Promise<Check[]> {
  const webBluetooth = "bluetooth" in navigator;
  return buildChecks({
    secureContext: window.isSecureContext,
    webBluetooth,
    bluetoothAvailable:
      webBluetooth && (await navigator.bluetooth.getAvailability().catch(() => false)),
  });
}

export function DeploymentCheck() {
  const [checks, setChecks] = useState<Check[]>([]);
  const [result, setResult] = useState("");

  useEffect(() => {
    let active = true;
    void runChecks().then((done) => {
      if (active) setChecks(done);
    });
    return () => {
      active = false;
    };
  }, []);

  // Only opens the browser's device chooser. It does not connect to the cube.
  async function findCube() {
    try {
      const device = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: "GAN" }] });
      setResult(`Found: ${device.name ?? "unnamed device"}`);
    } catch (error) {
      setResult(`No cube selected: ${errorText(error)}`);
    }
  }

  return (
    <div className="lab-help">
      <h3>Deployment check</h3>
      <p>
        Build <code>{BUILD}</code>
      </p>
      <ul>
        {checks.map(({ label, ok }) => (
          <li key={label} data-ok={ok}>
            {ok ? "✓ OK" : "✗ Problem"}: {label}
          </li>
        ))}
      </ul>
      <button type="button" disabled={!("bluetooth" in navigator)} onClick={() => void findCube()}>
        Find my cube
      </button>
      <p role="status" aria-label="Found cube">{result}</p>
    </div>
  );
}
