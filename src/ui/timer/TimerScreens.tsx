import { useEffect, useState, type MouseEvent } from "react";
import type { HoldController } from "../../app/holdTypes";
import type { LabController } from "../../app/types";
import { CubeConnection } from "../lab/CubeConnection";
import { useHold } from "../lab/HoldPart";
import { describeStatus, statusInputs } from "../lab/status";
import { useLab } from "../lab/useLab";
import { LiveCube } from "./LiveCube";
import "../lab/lab.css";
import "./timer.css";

export type Tab = "solve" | "algs";
type MenuPage = "algorithms" | "add" | "lab";

const LINKS: readonly [text: string, page: MenuPage, detail?: string][] = [
  ["Algorithms", "algorithms"],
  ["Add an algorithm", "add"],
  ["Lab", "lab"],
  ["Settings", "algorithms", "settings"],
];

/** A sidebar on a wide screen. Elsewhere it is shown only while it is open. */
export function Menu({ open, onClose, onGo }: { open: boolean; onClose: () => void; onGo: (page: MenuPage, detail?: string) => void }) {
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open, onClose]);
  const go = (page: MenuPage, detail?: string) => (event: MouseEvent) => {
    // Leave opening it in a new tab to the browser.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    onGo(page, detail);
  };
  return (
    <>
      {open && <div className="timer-veil" onClick={onClose} />}
      <nav className="timer-menu" aria-label="Menu" data-open={open}>
        <a
          href="#"
          aria-current="page"
          onClick={(event) => {
            event.preventDefault();
            if (open) onClose();
          }}
        >
          Timer
        </a>
        {LINKS.map(([text, page, detail]) => (
          <a key={text} href={detail ? `#${page}/${detail}` : `#${page}`} onClick={go(page, detail)}>
            {text}
          </a>
        ))}
        <h2>Side projects</h2>
        <a href="./mollerz.html">Mollerz memberships</a>
      </nav>
    </>
  );
}

export function MenuButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="timer-burger" aria-label="Menu" onClick={onOpen}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 6h18M3 12h18M3 18h18" />
      </svg>
    </button>
  );
}

/** Says whether a cube is connected. A tap connects one, and opens the rest about it. */
export function CubeButton({ lab, onOpen }: { lab: LabController; onOpen: () => void }) {
  const inputs = useLab(lab, statusInputs);
  const { connection, supported } = inputs;
  let text = "Connect cube";
  if (connection === "connecting") text = "Connecting…";
  if (connection === "connected") text = describeStatus(inputs, false).tone === "problem" ? "! Check the cube" : "✓ Cube connected";
  return (
    <button
      type="button"
      className="timer-chip"
      onClick={() => {
        // First, because the browser only allows it in the tap.
        if (connection === "disconnected" && supported) lab.actions.connect();
        onOpen();
      }}
    >
      {text}
    </button>
  );
}

/** The connection, over the page. It goes by itself once a cube is connected. */
export function CubeSheet({ lab, open, onClose }: { lab: LabController; open: boolean; onClose: () => void }) {
  // The address can still be asked for after it was closed.
  const asked = useLab(lab, ({ macPrompt }) => macPrompt !== null);
  return open || asked ? <OpenSheet lab={lab} onClose={onClose} /> : null;
}

function OpenSheet({ lab, onClose }: { lab: LabController; onClose: () => void }) {
  const connected = useLab(lab, ({ connection }) => connection.status === "connected");
  const [wasConnected] = useState(connected);
  useEffect(() => {
    if (connected && !wasConnected) onClose();
  }, [connected, wasConnected, onClose]);
  return (
    <div
      className="lab lab-backdrop"
      onClick={(event) => event.target === event.currentTarget && onClose()}
      onKeyDown={(event) => event.key === "Escape" && onClose()}
    >
      <div className="lab-dialog" role="dialog" aria-modal="true" aria-label="Your cube">
        <CubeConnection lab={lab} />
        <button type="button" autoFocus onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

const TABS = [["solve", "Solve"], ["algs", "Alg training"]] as const;

export function Tabs({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  return (
    <div className="timer-tabs" role="group" aria-label="What to train">
      {TABS.map(([name, text]) => (
        <button key={name} type="button" aria-pressed={name === tab} onClick={() => onTab(name)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Not built yet: only the places of things. */
export function SolveScreen({ lab, holding }: { lab: LabController; holding: HoldController }) {
  const { hold } = useHold(holding);
  return (
    <>
      <div className="timer-kinds" role="group" aria-label="What to solve">
        {["Edges", "Corners", "Full"].map((name) => (
          <button key={name} type="button" disabled>
            {name}
            <small>Coming soon</small>
          </button>
        ))}
      </div>
      <main className="timer-stage timer-solve">
        <h1 className="lab-hidden">Solve</h1>
        <LiveCube lab={lab} hold={hold} />
        <p className="timer-number">
          0<small>.00</small>
        </p>
        <p className="timer-hint">Timed solves are coming soon.</p>
      </main>
    </>
  );
}
