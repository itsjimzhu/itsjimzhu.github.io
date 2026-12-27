import { memo, useEffect, useState } from "react";
import type { LabController, LabState } from "../../app/types";
import { formatDuration } from "./format";
import { describeStatus, statusInputs, type Awaiting, type Tone } from "./status";
import { CAUSE_TEXT, type Cause } from "./trouble";
import { useLab } from "./useLab";

export const ICONS: Record<Tone, string> = { good: "✓", busy: "…", problem: "!", idle: "○" };

const SYNC_TEXT = { synced: "✓ In sync", lost: "! Out of sync", unknown: "? State not known" } as const;

const RECORDING_TEXT = {
  none: "",
  recording: "Recording started.",
  stopped: "Recording stopped. It is not saved yet.",
  saved: "Recording sent to your downloads.",
} as const;

function recordingStage({ recording }: LabState): keyof typeof RECORDING_TEXT {
  return recording.status === "stopped" && recording.exported ? "saved" : recording.status;
}

/** A snapshot often overtakes a move for a moment. Saying so each time would flicker. */
const ARRIVING_DELAY_MS = 500;
/** Moves that are still coming take far less than this. */
export const MISSING_DELAY_MS = 3000;

export function useAwaiting(waiting: boolean): Awaiting {
  const [awaiting, setAwaiting] = useState<Awaiting>(waiting ? "soon" : "moment");
  useEffect(() => {
    if (!waiting) return setAwaiting("moment");
    const timers = [
      setTimeout(() => setAwaiting("soon"), ARRIVING_DELAY_MS),
      setTimeout(() => setAwaiting("long"), MISSING_DELAY_MS),
    ];
    return () => timers.forEach(clearTimeout);
  }, [waiting]);
  return waiting ? awaiting : "moment";
}

interface StatusHeaderProps {
  lab: LabController;
  /** What the notice is about, or null for no notice. */
  cause: Cause | null;
  breaks: number;
  onCloseNotice: () => void;
  onLeave?: () => void;
}

export const StatusHeader = memo(function StatusHeader({ lab, cause, breaks, onCloseNotice, onLeave }: StatusHeaderProps) {
  const inputs = useLab(lab, statusInputs);
  const awaiting = useAwaiting(inputs.awaited > 0);
  const progress = useLab(lab, (state) => state.connection.progress);
  const name = useLab(lab, (state) => state.connection.deviceName);
  const stage = useLab(lab, recordingStage);
  const { tone, title, next } = describeStatus(inputs, cause !== null, awaiting);
  const connecting = inputs.kind !== "replay" && inputs.connection === "connecting";

  return (
    <header className="lab-header" data-tone={tone} data-alarm={inputs.recording && (cause !== null || tone === "problem")}>
      <h1 className="lab-hidden">Smart Cube Lab</h1>
      <div className="lab-top">
        <div className="lab-status" role="status" aria-label="Cube status">
          <span className="lab-icon" aria-hidden="true">
            {ICONS[tone]}
          </span>
          <div>
            <strong>{title}</strong>
            <p>{next}</p>
          </div>
        </div>
        {onLeave && (
          <button type="button" aria-label="Home, leave the Lab" onClick={onLeave}>
            <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
              <path d="M3 11.5 12 4l9 7.5M6 9.5V20h12V9.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
            </svg>
          </button>
        )}
      </div>
      <div className="lab-notice" data-shown={cause !== null}>
        <div role="alert" aria-label="Tracking notice">
          {cause && (
            <p key={`${cause}${breaks}`}>
              ! {CAUSE_TEXT[cause]}
              {inputs.recording && " during this recording"}
              {inputs.kind === "replay" && " in this replay"}.{breaks > 1 && ` ${breaks} breaks so far.`}
              {inputs.recording && " You can carry on. It is still worth saving."}
            </p>
          )}
        </div>
        {cause && !inputs.recording && (
          <button type="button" aria-label="Close tracking notice" onClick={onCloseNotice}>
            OK
          </button>
        )}
      </div>
      {connecting && progress && <p className="lab-progress">{progress}</p>}
      <ul className="lab-chips" aria-label="Cube and recording">
        {inputs.kind === "simulated" && <li>Simulated cube</li>}
        {inputs.kind === "replay" && <li>{SYNC_TEXT[inputs.sync]}</li>}
        {inputs.kind === "replay" && inputs.connection !== "connected" && <li>Recorded cube not connected</li>}
        {name && <li>{name}</li>}
        <BatteryChip lab={lab} />
        <RecordingChip lab={lab} />
      </ul>
      <p className="lab-hidden" role="status" aria-label="Recording status">
        {RECORDING_TEXT[stage]}
      </p>
    </header>
  );
});

function BatteryChip({ lab }: { lab: LabController }) {
  const percent = useLab(lab, (state) => state.batteryPercent);
  if (percent === null) return null;
  const low = percent <= 20;
  return <li data-tone={low ? "problem" : undefined}>{low ? `! Battery low: ${percent}%` : `Battery ${percent}%`}</li>;
}

function RecordingChip({ lab }: { lab: LabController }) {
  const stage = useLab(lab, recordingStage);
  const time = useLab(lab, (state) => formatDuration(state.recording.durationMs));
  if (stage === "recording") return <li data-tone="problem">● Recording {time}</li>;
  if (stage === "stopped") return <li data-tone="problem">! Recording not saved</li>;
  return null;
}
