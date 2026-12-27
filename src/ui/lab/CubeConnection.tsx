import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { LabController } from "../../app/types";
import { AddressHelp, SavedAddress } from "./CubePanel";
import { MacPrompt, useTypedMac } from "./MacPrompt";
import { MessageBar } from "./MessageBar";
import { CheckButton } from "./StartRecording";
import { describeStatus, statusInputs, type StatusInputs } from "./status";
import { ICONS, useAwaiting } from "./StatusHeader";
import { useDoubleTapGuard } from "./taps";
import { useLab } from "./useLab";
import "./lab.css";

/**
 * Whether the cube is connected and in sync, and the way to connect it, for any page other
 * than the Lab. It says what the Lab says, and brings its own styles. While the address
 * prompt is open, nothing else on the page can be used, and the app lets the back gesture
 * close it.
 */
export function CubeConnection({ lab }: { lab: LabController }) {
  const inputs = useLab(lab, statusInputs);
  const awaiting = useAwaiting(inputs.awaited > 0);
  const progress = useLab(lab, (state) => state.connection.progress);
  const macPrompt = useLab(lab, (state) => state.macPrompt);
  const { lastMac, setLastMac, forgetMac } = useTypedMac(lab);
  const guard = useDoubleTapGuard();
  const { tone, title, next } = describeStatus(inputs, false, awaiting);
  const { connection, supported } = inputs;
  const { actions } = lab;

  return (
    <section className="lab lab-connection" aria-label="Cube" onClickCapture={guard}>
      <div className="lab-header" data-tone={tone}>
        <div className="lab-status" role="status" aria-label="Cube status">
          <span className="lab-icon" aria-hidden="true">
            {ICONS[tone]}
          </span>
          <div>
            <strong>{title}</strong>
            <p>{nextHere(inputs, next)}</p>
          </div>
        </div>
        {connection === "connecting" && progress && <p className="lab-progress">{progress}</p>}
      </div>
      {!macPrompt && <MessageBar lab={lab} />}
      <div className="lab-actions">
        {connection === "disconnected" && supported && (
          <button key="connect" type="button" className="lab-primary" onClick={() => actions.connect()}>
            Connect cube
          </button>
        )}
        {connection === "connecting" && <span className="lab-gap" />}
        {connection === "connecting" && (
          <button key="cancel" type="button" onClick={() => actions.disconnect()}>
            Cancel
          </button>
        )}
        {connection === "connected" && <CheckButton key="check" lab={lab} />}
        {connection === "connected" && (
          <button key="disconnect" type="button" onClick={() => actions.disconnect()}>
            Disconnect
          </button>
        )}
      </div>
      {connection === "disconnected" && (
        <div>
          <AddressHelp lab={lab} />
          <SavedAddress lab={lab} onForget={forgetMac} />
        </div>
      )}
      {macPrompt && (
        <OverThePage>
          <MacPrompt lab={lab} prompt={macPrompt} lastMac={lastMac} onTypeMac={setLastMac} />
        </OverThePage>
      )}
    </section>
  );
}

/** Leaves out what is true only in the Lab: its picture, simulated cube and recordings. */
function nextHere({ supported, connection, sync, request }: StatusInputs, next: string): string {
  if (connection === "disconnected" && !supported) return "Open this page in Chrome on Android or Windows.";
  if (connection === "connected" && sync === "synced" && request !== "unanswered") return "";
  return next;
}

/** Shows its content over everything else, which cannot be used meanwhile. */
function OverThePage({ children }: { children: ReactNode }) {
  const [place] = useState(() => Object.assign(document.createElement("div"), { className: "lab" }));
  // Before the prompt's own effect, which moves the focus into it.
  useLayoutEffect(() => {
    const behind = [...document.body.children].filter((each) => !each.hasAttribute("inert"));
    for (const each of behind) each.setAttribute("inert", "");
    document.body.append(place);
    return () => {
      place.remove();
      for (const each of behind) each.removeAttribute("inert");
    };
  }, [place]);
  return createPortal(children, place);
}
