import { memo, useState } from "react";
import type { LabController, LabState } from "../../app/types";
import type { CaptureCubeState, CaptureDetails } from "../../capture/types";
import { formatDuration } from "./format";
import { CheckButton, canRecord, useFileQuestion, useStartRecording } from "./StartRecording";
import { CAUSE_TEXT, type Cause } from "./trouble";
import { useLab } from "./useLab";

interface RecordPanelProps {
  lab: LabController;
  /** The worst thing that happened to tracking during this recording. */
  cause: Cause | null;
}

export const RecordPanel = memo(function RecordPanel({ lab, cause }: RecordPanelProps) {
  const status = useLab(lab, (state) => state.recording.status);
  const exported = useLab(lab, (state) => state.recording.exported);
  const seen = useLab(lab, (state) => state.recording.fileSeen);
  const ready = useLab(lab, canRecord);
  const synced = useLab(lab, (state) => state.cube.sync === "synced");
  const inReplay = useLab(lab, (state) => state.connection.kind === "replay");
  const [editing, setEditing] = useState(false);
  // A change makes it unsaved, which shows the fields anyway. Saving then locks them again.
  if (editing && !exported) setEditing(false);

  let text = "Type a label, tap Start recording, then turn the cube.";
  if (!synced) text = "! The cube is not in sync. Tap Check cube before you start.";
  if (!ready) text = "Connect a cube before you record.";
  if (inReplay) text = "Leave the replay and connect a cube before you record.";
  if (status === "recording") text = "Recording. Tap Stop recording when you are done.";
  if (status === "stopped") {
    text = "! Not saved yet. Tap Save file to keep it.";
    // No tick: the browser does not say whether the file arrived.
    if (exported) text = "Sent to your downloads. Check that the file is there, then tap New recording.";
    if (exported && seen) text = "You said that the file is in your downloads. Tap New recording for the next test.";
  }
  return (
    <section className="lab-panel" data-panel="record" aria-labelledby="lab-record-title">
      <h2 id="lab-record-title">Record</h2>
      <p>{text}</p>
      {status !== "none" && <Breaks lab={lab} cause={cause} />}
      {status !== "none" && <Totals lab={lab} />}
      {status === "stopped" && exported && !editing ? (
        <SavedDetails lab={lab} onEdit={() => setEditing(true)} />
      ) : (
        <>
          {editing && <p>You are changing the saved recording. Save the file again afterwards.</p>}
          <DetailField lab={lab} field="label" name="Label" hint="Such as: slow M slices" />
          <DetailField lab={lab} field="expectedAlgorithm" name="Moves you plan to do" hint="Such as: R U R' U'" />
          <DetailField lab={lab} field="notes" name="Notes" hint="Anything odd that happened" />
        </>
      )}
      <p className="lab-small">Files leave out the cube's name and address. Text you type here is kept.</p>
    </section>
  );
});

/** Stays with the recording until it is replaced or thrown away. */
function Breaks({ lab, cause }: RecordPanelProps) {
  const breaks = useLab(lab, (state) => state.recording.discontinuities);
  if (breaks === 0 && !cause) return null;
  return (
    <p className="lab-warn">
      ! {CAUSE_TEXT[cause ?? "missed"]} during this recording. It is still worth saving. Say what you did in the notes.
    </p>
  );
}

/** Not in fields, so that typing the next label cannot change this one. */
function SavedDetails({ lab, onEdit }: { lab: LabController; onEdit: () => void }) {
  const details = useLab(lab, ({ recording }) => ({
    Label: recording.label,
    "Planned moves": recording.expectedAlgorithm,
    Notes: recording.notes,
  }));
  return (
    <>
      <dl className="lab-facts" aria-label="Saved details">
        {Object.entries(details).map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value ?? "None"}</dd>
          </div>
        ))}
      </dl>
      <button type="button" onClick={onEdit}>
        Edit saved details
      </button>
    </>
  );
}

/** A tick only for what the cube itself has confirmed. */
function stateText(state: CaptureCubeState | null, checked: boolean | null): string {
  if (checked === null) return "… Asking the cube";
  if (!state) return "! Not known";
  if (checked) return state.source === "device" ? "✓ Sent by the cube" : "✓ Checked with the cube";
  return state.source === "device" ? "! Sent by the cube before, not checked again" : "! Worked out from moves, not checked";
}

/** None is claimed only if the end is known: after a sleep, a break may not have shown yet. */
function breaksText({ status, discontinuities, endState, endChecked }: LabState["recording"]): string {
  if (discontinuities > 0) return `! ${discontinuities}`;
  return status === "stopped" && endChecked !== null && !endState ? "! Not known" : "None";
}

/** Apart from the fields, because gyro samples change the event count. */
function Totals({ lab }: { lab: LabController }) {
  const time = useLab(lab, (state) => formatDuration(state.recording.durationMs));
  const count = useLab(lab, (state) => state.recording.eventCount);
  const breaks = useLab(lab, (state) => breaksText(state.recording));
  const start = useLab(lab, (state) => stateText(state.recording.startState, state.recording.startChecked));
  const end = useLab(lab, (state) =>
    state.recording.status === "recording" ? "Known when you stop" : stateText(state.recording.endState, state.recording.endChecked),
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
        <dt>Breaks in tracking</dt>
        <dd>{breaks}</dd>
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
  const { start, question } = useStartRecording(lab);
  const file = useFileQuestion(lab);
  const [asking, setAsking] = useState(false);
  if (asking && (exported || status === "none")) setAsking(false);
  const { actions } = lab;

  if (status === "none") {
    if (question) return question;
    return (
      <div className="lab-actions">
        <button type="button" className="lab-primary" disabled={!ready} onClick={start}>
          Start recording
        </button>
        <CheckButton lab={lab} />
      </div>
    );
  }
  if (file.question) return file.question;
  if (asking) {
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
      {status === "recording" && <CheckButton key="check" lab={lab} />}
      {status === "stopped" && exported && (
        <button key="new" type="button" className="lab-primary" onClick={() => file.ask(actions.discardRecording)}>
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
      <button key="throw" type="button" onClick={() => (exported ? file.ask(actions.discardRecording) : setAsking(true))}>
        Throw away
      </button>
    </div>
  );
}
