import { memo, useRef } from "react";
import type { LabController } from "../../app/types";
import { REPLAY_SPEEDS } from "../../capture/types";
import { formatDuration } from "./format";
import { useLab } from "./useLab";

export const ReplayPanel = memo(function ReplayPanel({ lab }: { lab: LabController }) {
  const loaded = useLab(lab, (state) => state.replay.status !== "none");
  const live = useLab(lab, ({ connection }) => connection.kind !== "replay" && connection.status !== "disconnected");
  return (
    <section className="lab-panel" data-panel="replay" aria-labelledby="lab-replay-title">
      <h2 id="lab-replay-title">Replay</h2>
      {loaded ? (
        <>
          <Position lab={lab} />
          <About lab={lab} />
          <LoadButton lab={lab} text="Load another file" />
        </>
      ) : (
        <>
          <p>Load a saved recording to play it back without a cube.</p>
          {live && <p>! Loading one disconnects your cube.</p>}
        </>
      )}
    </section>
  );
});

function Position({ lab }: { lab: LabController }) {
  const replay = useLab(lab, (state) => state.replay);
  const time = `${formatDuration(replay.positionMs)} of ${formatDuration(replay.durationMs)}`;
  return (
    <div className="lab-position">
      <progress aria-label="Replay position" value={replay.positionMs} max={Math.max(1, replay.durationMs)} />
      <p>
        <strong>{time}</strong>, event {replay.position} of {replay.eventCount}
      </p>
    </div>
  );
}

function About({ lab }: { lab: LabController }) {
  const about = useLab(lab, ({ replay }) => ({
    File: replay.fileName,
    Label: replay.label,
    "Planned moves": replay.expectedAlgorithm,
    Notes: replay.notes,
  }));
  return (
    <dl className="lab-facts">
      {Object.entries(about).map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value ?? "None"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function LoadButton({ lab, text, primary }: { lab: LabController; text: string; primary?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={primary ? "lab-primary" : undefined} onClick={() => input.current?.click()}>
        {text}
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label="Recording file"
        onChange={({ target }) => {
          const file = target.files?.[0];
          if (file) lab.actions.loadReplay(file);
          // So that choosing the same file again counts as a change.
          target.value = "";
        }}
      />
    </>
  );
}

export function ReplayActions({ lab, withSpeed }: { lab: LabController; withSpeed: boolean }) {
  const status = useLab(lab, (state) => state.replay.status);
  const speed = useLab(lab, (state) => state.replay.speed);
  const { actions } = lab;
  return (
    <>
      {withSpeed && (
        <div className="lab-choices" role="group" aria-label="Replay speed">
          {REPLAY_SPEEDS.map((option) => (
            <button key={option} type="button" aria-pressed={option === speed} onClick={() => actions.setReplaySpeed(option)}>
              {option}×
            </button>
          ))}
        </div>
      )}
      <div className="lab-actions">
        {status === "playing" ? (
          <button type="button" className="lab-primary" onClick={() => actions.pauseReplay()}>
            Pause
          </button>
        ) : (
          <button type="button" className="lab-primary" onClick={() => actions.playReplay()}>
            {status === "finished" ? "Play again" : "Play"}
          </button>
        )}
        <button type="button" onClick={() => actions.restartReplay()}>
          Restart
        </button>
        <button type="button" onClick={() => actions.disconnect()}>
          Leave
        </button>
      </div>
    </>
  );
}
