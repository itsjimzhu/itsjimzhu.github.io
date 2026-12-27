import { useEffect, useState } from "react";
import { useLab } from "../ui/lab/useLab";
import { hasLiveCube, type SmartCubeLab } from "./lab";

/** On the home page: says that a cube is connected, because it stays so between pages. Shows nothing without one. */
export function HomeCube({ lab, onDisconnect }: { lab: SmartCubeLab; onDisconnect: () => void }) {
  // The simulated cube goes when the Lab is left, a moment after this is first shown.
  const connected = useLab(lab, (state) => hasLiveCube(state) && state.connection.kind === "bluetooth");
  const [wasConnected, setWasConnected] = useState(false);
  useEffect(() => {
    if (connected) setWasConnected(true);
  }, [connected]);

  let text = "";
  if (connected) text = "✓ Your cube is connected.";
  else if (wasConnected) text = "Your cube is disconnected.";
  return (
    <section aria-label="Cube">
      <p role="status">{text}</p>
      {connected && (
        <button
          type="button"
          onClick={() => {
            onDisconnect();
            lab.actions.disconnect();
          }}
        >
          Disconnect
        </button>
      )}
    </section>
  );
}
