import { memo } from "react";
import type { LabController, LabState } from "../../app/types";
import { formatDuration } from "./format";
import { describeStatus, statusInputs, type Tone } from "./status";
import { useLab } from "./useLab";

const ICONS: Record<Tone, string> = { good: "✓", busy: "…", problem: "!", idle: "○" };

const SYNC_TEXT = { synced: "✓ In sync", lost: "! Out of sync", unknown: "? State not known" } as const;

const RECORDING_TEXT = {
  none: "",
  recording: "Recording started.",
  stopped: "Recording stopped. It is not saved yet.",
  saved: "Recording saved.",
} as const;

function recordingStage({ recording }: LabState): keyof typeof RECORDING_TEXT {
  return recording.status === "stopped" && recording.exported ? "saved" : recording.status;
}

export const StatusHeader = memo(function StatusHeader({ lab }: { lab: LabController }) {
  const inputs = useLab(lab, statusInputs);
  const progress = useLab(lab, (state) => state.connection.progress);
  const name = useLab(lab, (state) => state.connection.deviceName);
  const stage = useLab(lab, recordingStage);
  const { tone, title, next } = describeStatus(inputs);
  const connecting = inputs.kind !== "replay" && inputs.connection === "connecting";

  return (
    <header className="lab-header" data-tone={tone}>
      <h1 className="lab-hidden">Smart Cube Lab</h1>
      <div className="lab-status" role="status" aria-label="Cube status">
        <span className="lab-icon" aria-hidden="true">
          {ICONS[tone]}
        </span>
        <div>
          <strong>{title}</strong>
          <p>{next}</p>
        </div>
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
