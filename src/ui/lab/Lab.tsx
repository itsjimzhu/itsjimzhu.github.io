import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { HoldController } from "../../app/holdTypes";
import type { LabController } from "../../app/types";
import { CubePanel, TurnPad } from "./CubePanel";
import { LeavePrompt, type LabExit } from "./LeavePrompt";
import { LogPanel } from "./LogPanel";
import { MacPrompt, useTypedMac } from "./MacPrompt";
import { MessageBar } from "./MessageBar";
import { RecordActions, RecordPanel } from "./RecordPanel";
import { LoadButton, ReplayActions, ReplayPanel } from "./ReplayPanel";
import { CheckButton, useStartRecording } from "./StartRecording";
import { StatusHeader } from "./StatusHeader";
import { useDoubleTapGuard } from "./taps";
import { useTrouble } from "./trouble";
import { useLab } from "./useLab";
import "./lab.css";

const TABS = { cube: "Cube", log: "Log", record: "Record", replay: "Replay" } as const;
type Tab = keyof typeof TABS;

/**
 * The Smart Cube Lab. It fills the height of the screen, so give it the whole page.
 * A phone shows one panel at a time. A wide screen shows the cube beside the others.
 * Everything to tap often is at the bottom, within reach of a thumb. `children` come last in the
 * panel with the cube: keep them the same element, or that panel renders with every tap.
 */
export function Lab({ lab, holding, exit, children }: { lab: LabController; holding: HoldController; exit?: LabExit; children?: ReactNode }) {
  const [tab, setTab] = useState<Tab>("cube");
  const [choosingHold, setChoosingHold] = useState(false);
  const show = useCallback((name: Tab) => {
    setChoosingHold(false);
    setTab(name);
  }, []);
  const closeFirst = exit?.closeFirst;
  useEffect(() => (choosingHold ? closeFirst?.(() => setChoosingHold(false)) : undefined), [choosingHold, closeFirst]);
  const macPrompt = useLab(lab, (state) => state.macPrompt);
  const { lastMac, setLastMac, forgetMac } = useTypedMac(lab);
  const trouble = useTrouble(lab);
  const guard = useDoubleTapGuard();
  return (
    <div className="lab" onClickCapture={guard}>
      <div className="lab-screen" data-tab={tab} inert={macPrompt !== null || exit?.asking}>
        <StatusHeader lab={lab} cause={trouble.cause} breaks={trouble.breaks} onCloseNotice={trouble.close} onLeave={exit?.leave} />
        <div className="lab-panels">
          <CubePanel lab={lab} holding={holding} choosingHold={choosingHold} onChooseHold={setChoosingHold} onForgetMac={forgetMac}>
            {children}
          </CubePanel>
          <LogPanel lab={lab} holding={holding} />
          <RecordPanel lab={lab} cause={trouble.recordingCause} />
          <ReplayPanel lab={lab} />
        </div>
        <footer className="lab-dock">
          {!macPrompt && <MessageBar lab={lab} />}
          <Actions lab={lab} holding={holding} tab={tab} onShow={show} />
          <nav className="lab-tabs" aria-label="Lab sections">
            {Object.entries(TABS).map(([name, text]) => (
              <button
                key={name}
                type="button"
                data-for={name}
                aria-current={name === tab ? "page" : undefined}
                onClick={() => show(name as Tab)}
              >
                {text}
              </button>
            ))}
          </nav>
        </footer>
      </div>
      {macPrompt && <MacPrompt lab={lab} prompt={macPrompt} lastMac={lastMac} onTypeMac={setLastMac} />}
      {exit?.asking && <LeavePrompt lab={lab} exit={exit} />}
    </div>
  );
}

interface ActionsProps {
  lab: LabController;
  holding: HoldController;
  tab: Tab;
  onShow: (tab: Tab) => void;
}

/** The main controls for what is on screen. */
function Actions({ lab, holding, tab, onShow }: ActionsProps) {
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
  return <CubeActions lab={lab} holding={holding} withTurns={tab === "cube"} onSave={() => onShow("record")} />;
}

interface CubeActionsProps {
  lab: LabController;
  holding: HoldController;
  withTurns: boolean;
  onSave: () => void;
}

function CubeActions({ lab, holding, withTurns, onSave }: CubeActionsProps) {
  const { kind, status } = useLab(lab, (state) => state.connection);
  const recording = useLab(lab, ({ recording: { status: stage, exported } }) => (exported ? "none" : stage));
  const supported = useLab(lab, (state) => state.bluetoothSupported);
  const { start, question } = useStartRecording(lab);
  const { actions } = lab;

  if (status === "connecting") {
    // Cancel is on the right, away from Connect cube, so it can work at once.
    return (
      <div className="lab-actions">
        <span className="lab-gap" />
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
    // A simulated cube cannot come back, and a new cube would end its recording.
    if (kind === "simulated" && recording === "recording") return <div className="lab-actions">{stop}</div>;
    return (
      <div className="lab-actions">
        {supported && (
          <button key="connect" type="button" className="lab-primary" onClick={() => actions.connect()}>
            Connect cube
          </button>
        )}
        {recording === "recording" ? (
          stop
        ) : (
          <button key="simulate" type="button" className={supported ? undefined : "lab-primary"} onClick={() => actions.startSimulatedCube()}>
            Use simulated cube
          </button>
        )}
        {!supported && <LoadButton key="load" lab={lab} text="Load a recording" />}
      </div>
    );
  }
  if (question) return question;
  return (
    <>
      {withTurns && kind === "simulated" && <TurnPad lab={lab} holding={holding} />}
      <div className="lab-actions">
        {recording === "recording" && stop}
        {recording === "none" && (
          <button key="record" type="button" className="lab-primary" onClick={start}>
            Start recording
          </button>
        )}
        {recording === "stopped" && (
          <button key="save" type="button" className="lab-primary" onClick={onSave}>
            Save recording
          </button>
        )}
        <CheckButton key="check" lab={lab} />
        <button key="disconnect" type="button" onClick={() => actions.disconnect()}>
          Disconnect
        </button>
      </div>
    </>
  );
}
