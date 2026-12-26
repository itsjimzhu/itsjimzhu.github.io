import { useState } from "react";
import type { LabController } from "../../app/types";
import { CubePanel, TurnPad } from "./CubePanel";
import { LogPanel } from "./LogPanel";
import { MacPrompt } from "./MacPrompt";
import { MessageBar } from "./MessageBar";
import { RecordActions, RecordPanel } from "./RecordPanel";
import { LoadButton, ReplayActions, ReplayPanel } from "./ReplayPanel";
import { StatusHeader } from "./StatusHeader";
import { useLab } from "./useLab";
import "./lab.css";

const TABS = { cube: "Cube", log: "Log", record: "Record", replay: "Replay" } as const;
type Tab = keyof typeof TABS;

/**
 * The Smart Cube Lab. It fills the height of the screen, so give it the whole page.
 * A phone shows one panel at a time. A wide screen shows the cube beside the others.
 * Everything to tap often is at the bottom, within reach of a thumb.
 */
export function Lab({ lab }: { lab: LabController }) {
  const [tab, setTab] = useState<Tab>("cube");
  const macPrompt = useLab(lab, (state) => state.macPrompt);
  return (
    <div className="lab">
      <div className="lab-screen" data-tab={tab} inert={macPrompt !== null}>
        <StatusHeader lab={lab} />
        <div className="lab-panels">
          <CubePanel lab={lab} />
          <LogPanel lab={lab} />
          <RecordPanel lab={lab} />
          <ReplayPanel lab={lab} />
        </div>
        <footer className="lab-dock">
          {!macPrompt && <MessageBar lab={lab} />}
          <Actions lab={lab} tab={tab} onShow={setTab} />
          <nav className="lab-tabs" aria-label="Lab sections">
            {Object.entries(TABS).map(([name, text]) => (
              <button
                key={name}
                type="button"
                data-for={name}
                aria-current={name === tab ? "page" : undefined}
                onClick={() => setTab(name as Tab)}
              >
                {text}
              </button>
            ))}
          </nav>
        </footer>
      </div>
      {macPrompt && <MacPrompt lab={lab} prompt={macPrompt} />}
    </div>
  );
}

interface ActionsProps {
  lab: LabController;
  tab: Tab;
  onShow: (tab: Tab) => void;
}

/** The main controls for what is on screen. */
function Actions({ lab, tab, onShow }: ActionsProps) {
  const kind = useLab(lab, (state) => state.connection.kind);
  if (tab === "record") return <RecordActions lab={lab} />;
  if (kind === "replay") return <ReplayActions lab={lab} withSpeed={tab === "replay"} />;
  if (tab === "replay") {
    return (
      <div className="lab-actions">
        <LoadButton lab={lab} text="Load a recording" primary />
      </div>
    );
  }
  return <CubeActions lab={lab} withTurns={tab === "cube"} onSave={() => onShow("record")} />;
}

function CubeActions({ lab, withTurns, onSave }: { lab: LabController; withTurns: boolean; onSave: () => void }) {
  const { kind, status, info } = useLab(lab, (state) => state.connection);
  const request = useLab(lab, (state) => state.cube.request);
  const recording = useLab(lab, ({ recording: { status: stage, exported } }) => (exported ? "none" : stage));
  const { actions } = lab;

  if (status === "connecting") {
    return (
      <div className="lab-actions">
        <button key="cancel" type="button" onClick={() => actions.disconnect()}>
          Cancel
        </button>
      </div>
    );
  }
  const stop = (
    <button key="stop" type="button" className="lab-warning" onClick={() => actions.stopRecording()}>
      Stop recording
    </button>
  );
  if (status === "disconnected") {
    return (
      <div className="lab-actions">
        <button key="connect" type="button" className="lab-primary" onClick={() => actions.connect()}>
          Connect cube
        </button>
        {recording === "recording" ? (
          stop
        ) : (
          <button key="simulate" type="button" onClick={() => actions.startSimulatedCube()}>
            Use simulated cube
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      {withTurns && kind === "simulated" && <TurnPad lab={lab} />}
      <div className="lab-actions">
        {recording === "recording" && stop}
        {recording === "none" && (
          <button key="record" type="button" className="lab-primary" onClick={() => actions.startRecording()}>
            Start recording
          </button>
        )}
        {recording === "stopped" && (
          <button key="save" type="button" className="lab-primary" onClick={onSave}>
            Save recording
          </button>
        )}
        {info?.capabilities.commands.requestFacelets && (
          <button key="check" type="button" aria-busy={request === "waiting"} onClick={() => actions.requestState()}>
            {request === "waiting" ? "Checking…" : "Check cube"}
          </button>
        )}
        <button key="disconnect" type="button" onClick={() => actions.disconnect()}>
          Disconnect
        </button>
      </div>
    </>
  );
}
