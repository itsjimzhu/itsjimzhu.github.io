import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { DeploymentCheck } from "../ui/DeploymentCheck";
import { hasUnsavedRecording, type SmartCubeLab } from "./lab";
import { LabPage } from "./LabPage";

const LAB = "#lab";
/** Marks a history entry that has the home page right before it. */
const OVER_HOME = { overHome: true };

const inLab = () => location.hash === LAB;

/**
 * The home page, and the Lab at #lab. The home page is always the entry before the Lab,
 * so Android's back gesture leads there, and can be stopped if a recording would be lost.
 */
export function App() {
  const [showLab, setShowLab] = useState(inLab);
  const [asking, setAsking] = useState(false);
  const lab = useRef<SmartCubeLab | null>(null);
  const leavingAnyway = useRef(false);

  useEffect(() => {
    if (!inLab() || history.state?.overHome) return;
    // Opened from a bookmark.
    history.replaceState(null, "", location.pathname + location.search);
    history.pushState(OVER_HOME, "", LAB);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      if (!inLab() && lab.current && !leavingAnyway.current && hasUnsavedRecording(lab.current.getState())) {
        // Too late to stop it, so go back in. The Lab is still open meanwhile.
        history.forward();
        setAsking(true);
        return;
      }
      leavingAnyway.current = false;
      if (!inLab()) setAsking(false);
      setShowLab(inLab());
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const onOpen = useCallback((opened: SmartCubeLab | null) => void (lab.current = opened), []);
  const exit = useMemo(
    () => ({
      asking,
      leave() {
        if (lab.current && hasUnsavedRecording(lab.current.getState())) setAsking(true);
        else history.back();
      },
      stay: () => setAsking(false),
      leaveAnyway() {
        leavingAnyway.current = true;
        history.back();
      },
    }),
    [asking],
  );

  function openLab(event: MouseEvent) {
    // Leave opening it in a new tab to the browser.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    history.pushState(OVER_HOME, "", LAB);
    setShowLab(true);
  }

  if (showLab) return <LabPage onOpen={onOpen} exit={exit} />;
  return (
    <main>
      <h1>Smart Cube Trainer</h1>
      <p>
        <a className="big-link" href={LAB} onClick={openLab}>
          Open the Smart Cube Lab
        </a>
      </p>
      <p>Connect your cube, watch it move, and record, save and replay tests.</p>
      <DeploymentCheck />
      <p>
        <a href="./mollerz.html" style={{ display: "inline-flex", alignItems: "center", minHeight: "max(44px, 2.75rem)" }}>
          Mollerz memberships
        </a>
      </p>
    </main>
  );
}
