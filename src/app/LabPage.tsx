import { useEffect, useState } from "react";
import { loadCube } from "../cube/state";
import { Lab } from "../ui/lab/Lab";
import type { LabExit } from "../ui/lab/LeavePrompt";
import { openLab, type OpenLab } from "./browser";
import type { SmartCubeLab } from "./lab";

interface LabPageProps {
  /** Told which Lab is open, so that the page can ask before leaving it. Null once closed. */
  onOpen: (lab: SmartCubeLab | null) => void;
  exit: LabExit;
}

/** One Lab for as long as this is shown. Leaving disconnects the cube. */
export function LabPage({ onOpen, exit }: LabPageProps) {
  const [lab, setLab] = useState<SmartCubeLab | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let left = false;
    let open: OpenLab | null = null;
    loadCube().then(
      (cube) => {
        if (left) return;
        open = openLab(cube);
        onOpen(open.lab);
        setLab(open.lab);
      },
      () => setFailed(true),
    );
    return () => {
      left = true;
      onOpen(null);
      open?.close();
    };
  }, [onOpen]);

  if (lab) return <Lab lab={lab} exit={exit} />;
  return (
    <main>
      <h1>Smart Cube Lab</h1>
      <p role="status">{failed ? "The Lab could not be loaded. Check your connection, then reload the page." : "Loading…"}</p>
      <button type="button" onClick={exit.leave}>
        Home
      </button>
    </main>
  );
}
