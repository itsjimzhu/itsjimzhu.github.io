import { memo, useState } from "react";
import type { LabController, LabState } from "../../app/types";
import type { CaptureCubeState, CaptureDetails } from "../../capture/types";
import { formatDuration } from "./format";
import { useLab } from "./useLab";

function canRecord({ connection }: LabState): boolean {
  return connection.status === "connected" && connection.kind !== "replay";
}

export const RecordPanel = memo(function RecordPanel({ lab }: { lab: LabController }) {
  const status = useLab(lab, (state) => state.recording.status);
  const exported = useLab(lab, (state) => state.recording.exported);
  const ready = useLab(lab, canRecord);
  const inReplay = useLab(lab, (state) => state.connection.kind === "replay");
  let text = "Tap Start recording, then turn the cube.";
  if (!ready) text = "Connect a cube before you record.";
  if (inReplay) text = "Leave the replay and connect a cube before you record.";
  if (status === "recording") text = "Recording. Tap Stop recording when you are done.";
  if (status === "stopped") {
    text = exported ? "✓ Saved as a file. A new recording replaces this one." : "! Not saved yet. Tap Save file to keep it.";
  }
  return (
    <section className="lab-panel" data-panel="record" aria-labelledby="lab-record-title">
      <h2 id="lab-record-title">Record</h2>
      <p>{text}</p>
      {status !== "none" && <Totals lab={lab} />}
      <DetailField lab={lab} field="label" name="Label" hint="Such as: slow M slices" />
      <DetailField lab={lab} field="expectedAlgorithm" name="Moves you plan to do" hint="Such as: R U R' U'" />
      <DetailField lab={lab} field="notes" name="Notes" hint="Anything odd that happened" />
      <p className="lab-small">Files leave out the cube's name and address. Text you type here is kept.</p>
    </section>
  );
});

function stateText(state: CaptureCubeState | null): string {
  if (!state) return "! Not known";
  return state.source === "device" ? "✓ Sent by the cube" : "✓ Worked out from moves";
}

/** Apart from the fields, because gyro samples change the event count. */
function Totals({ lab }: { lab: LabController }) {
  const time = useLab(lab, (state) => formatDuration(state.recording.durationMs));
  const count = useLab(lab, (state) => state.recording.eventCount);
  const start = useLab(lab, (state) => stateText(state.recording.startState));
  const end = useLab(lab, (state) =>
    state.recording.status === "recording" ? "Known when you stop" : stateText(state.recording.endState),
  );
  return (
    <dl className="lab-facts">
      <div>
        <dt>Length</dt>
        <dd>{time}</dd>
      </div>
      <div>
        <dt>Events</dt>
        <dd>{count}</dd>
      </div>
      <div>
        <dt>Cube at start</dt>
        <dd>{start}</dd>
      </div>
      <div>
        <dt>Cube at end</dt>
        <dd>{end}</dd>
      </div>
    </dl>
  );
}

interface DetailFieldProps {
  lab: LabController;
  field: keyof CaptureDetails;
  name: string;
  hint: string;
}

function DetailField({ lab, field, name, hint }: DetailFieldProps) {
  const saved = useLab(lab, (state) => state.recording[field]) ?? "";
  // The controller may answer a frame late, which would move the cursor while typing.
  const [draft, setDraft] = useState<string | null>(null);
  const props = {
    value: draft ?? saved,
    placeholder: hint,
    autoComplete: "off",
    onFocus: () => setDraft(saved),
    onBlur: () => setDraft(null),
    onChange: ({ target }: { target: { value: string } }) => {
      setDraft(target.value);
      lab.actions.editRecording({ [field]: target.value === "" ? null : target.value });
    },
  };
  return (
    <label className="lab-field">
      {name}
      {field === "notes" ? (
        <textarea rows={3} {...props} />
      ) : (
        <input type="text" {...props} {...(field === "expectedAlgorithm" && { autoCapitalize: "off", spellCheck: false })} />
      )}
    </label>
  );
}

export function RecordActions({ lab }: { lab: LabController }) {
  const status = useLab(lab, (state) => state.recording.status);
  const exported = useLab(lab, (state) => state.recording.exported);
  const ready = useLab(lab, canRecord);
  const [asking, setAsking] = useState(false);
  const { actions } = lab;

  if (status === "none") {
    return (
      <div className="lab-actions">
        <button type="button" className="lab-primary" disabled={!ready} onClick={() => actions.startRecording()}>
          Start recording
        </button>
      </div>
    );
  }
  if (asking && !exported) {
    // "Keep it" is where "Throw away" was, so a double tap cannot lose a recording.
    return (
      <div role="group" aria-labelledby="lab-discard">
        <p id="lab-discard">
          <strong>Throw away this recording?</strong> It is not saved.
        </p>
        <div className="lab-actions">
          <button
            key="discard"
            type="button"
            className="lab-warning"
            onClick={() => {
              setAsking(false);
              actions.discardRecording();
            }}
          >
            Yes, throw away
          </button>
          <button key="keep" type="button" autoFocus onClick={() => setAsking(false)}>
            Keep it
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="lab-actions">
      {status === "recording" && (
        <button key="stop" type="button" className="lab-primary" onClick={() => actions.stopRecording()}>
          Stop recording
        </button>
      )}
      {status === "stopped" && exported && (
        <button key="new" type="button" className="lab-primary" disabled={!ready} onClick={() => actions.startRecording()}>
          New recording
        </button>
      )}
      {status === "stopped" && (
        <button
          key="save"
          type="button"
          className={exported ? undefined : "lab-primary"}
          onClick={() => actions.exportRecording()}
        >
          {exported ? "Save again" : "Save file"}
        </button>
      )}
      <button key="throw" type="button" onClick={() => (exported ? actions.discardRecording() : setAsking(true))}>
        Throw away
      </button>
    </div>
  );
}
