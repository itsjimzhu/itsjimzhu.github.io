import { memo, useEffect, useState } from "react";
import { turnAsHeld, turnAsReported } from "../../algs/view";
import type { HoldController } from "../../app/holdTypes";
import type { LabController, LabState } from "../../app/types";
import type { DeviceKind, GyroEvent } from "../../device/types";
import { SOLVED_FACELETS } from "../../cube/facelets";
import { FACES } from "../../cube/moves";
import { CubePicture } from "../cube/CubePicture";
import { HoldLine, HoldPart, useHold } from "./HoldPart";
import { MacHelp } from "./MacPrompt";
import { useLab } from "./useLab";

interface CubePanelProps {
  lab: LabController;
  holding: HoldController;
  choosingHold: boolean;
  onChooseHold: (open: boolean) => void;
  onForgetMac: () => void;
}

export const CubePanel = memo(function CubePanel({ lab, holding, choosingHold, onChooseHold, onForgetMac }: CubePanelProps) {
  return (
    <section className="lab-panel" data-panel="cube" aria-labelledby="lab-cube-title">
      <h2 id="lab-cube-title" className="lab-hidden">
        Cube
      </h2>
      <Picture lab={lab} holding={holding} />
      <HoldPart holding={holding} open={choosingHold} onOpen={onChooseHold} />
      <AddressHelp lab={lab} />
      <LastMove lab={lab} holding={holding} />
      <Tracking lab={lab} />
      <Gyro lab={lab} />
      <Details lab={lab} />
      <SavedAddress lab={lab} onForget={onForgetMac} />
    </section>
  );
});

const PICTURE_OF: Record<DeviceKind, string> = {
  bluetooth: "Live cube",
  simulated: "Simulated cube",
  replay: "Recorded cube",
};

interface HeldProps {
  lab: LabController;
  holding: HoldController;
}

function Picture({ lab, holding }: HeldProps) {
  const { hold } = useHold(holding);
  const facelets = useLab(lab, (state) => state.cube.current?.facelets ?? null);
  const sure = useLab(lab, ({ cube }) => cube.sync === "synced" && cube.request !== "unanswered");
  const kind = useLab(lab, (state) => state.connection.kind);
  const trusted = facelets !== null && sure;
  let caption = "No cube state yet";
  if (facelets) caption = trusted ? PICTURE_OF[kind ?? "bluetooth"] : "! Last known state. It may be wrong.";
  if (trusted && facelets === SOLVED_FACELETS) caption += ": solved";
  return (
    <figure className="lab-picture" data-trusted={trusted}>
      <CubePicture facelets={facelets} hold={hold} />
      <figcaption>
        {caption}
        {hold && <HoldLine hold={hold} compare={facelets !== null && kind === "bluetooth"} />}
      </figcaption>
    </figure>
  );
}

/** Here too, because the address has to be looked up while no cube is connected. */
export function AddressHelp({ lab }: { lab: LabController }) {
  const shown = useLab(
    lab,
    ({ bluetoothSupported, connection: { kind, status } }) => bluetoothSupported && status === "disconnected" && kind !== "replay",
  );
  if (!shown) return null;
  return (
    <details className="lab-details">
      <summary>Find your cube's MAC address</summary>
      <MacHelp />
    </details>
  );
}

/** Folded away, so that a slip of the thumb does not cost typing the address again. */
export function SavedAddress({ lab, onForget }: { lab: LabController; onForget: () => void }) {
  const saved = useLab(lab, (state) => state.macRemembered);
  if (!saved) return null;
  return (
    <details className="lab-details">
      <summary>Saved MAC address</summary>
      <div className="lab-help">
        <p>This browser remembers your cube's address, so you are not asked each time. It is never in recordings.</p>
        <p>Forget it to use another cube, or if connecting keeps failing.</p>
        <button type="button" onClick={onForget}>
          Forget the address
        </button>
      </div>
    </details>
  );
}

function LastMove({ lab, holding }: HeldProps) {
  const { hold } = useHold(holding);
  const move = useLab(lab, (state) => state.cube.lastMove?.move ?? null);
  const count = useLab(lab, (state) => state.cube.moveCount);
  return (
    <dl className="lab-big">
      <div>
        <dt>Last move</dt>
        <dd>{move && hold ? turnAsHeld(move, hold) : "None"}</dd>
      </div>
      <div>
        <dt>Moves</dt>
        <dd>{count}</dd>
      </div>
    </dl>
  );
}

function reportText({ lastReport, lastReportMatched, sync }: LabState["cube"]): string {
  if (!lastReport) return "None yet";
  if (lastReport.source !== "device") return "From software, so it proves nothing";
  if (lastReportMatched === null) return "Received. Not compared with our moves";
  if (lastReportMatched && sync !== "synced") return "Matched, but that was before sync was lost";
  return lastReportMatched ? "✓ Matched our moves" : "! Did not match our moves";
}

function Tracking({ lab }: { lab: LabController }) {
  const report = useLab(lab, (state) => reportText(state.cube));
  const missed = useLab(lab, (state) => state.cube.missedMoves);
  const breaks = useLab(lab, (state) => state.cube.discontinuities);
  const request = useLab(lab, (state) => state.cube.request);
  const requestText = { idle: "Not waiting", waiting: "… Waiting for the cube", unanswered: "! No answer" }[request];
  return (
    <>
      <h3>Tracking</h3>
      <dl className="lab-facts">
        <Fact name="Moves missing now" value={missed ?? "Not known"} />
        <Fact name="Breaks in tracking" value={breaks} />
        <Fact name="Last report from cube" value={report} />
        <Fact name="Check cube" value={requestText} />
      </dl>
    </>
  );
}

function Fact({ name, value }: { name: string; value: string | number }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** From arrival times, which can go backwards, so use the whole span. */
function gyroRate({ log }: LabState): number | null {
  if (log.gyro.length < 2) return null;
  const times = log.gyro.map((sample) => sample.hostReceivedMs);
  const span = Math.max(...times) - Math.min(...times);
  return span > 0 ? Math.round(((times.length - 1) * 1000) / span) : null;
}

/** Samples normally come many times a second. */
const GYRO_STOPPED_MS = 1000;

function useStopped(gyro: GyroEvent | null): boolean {
  const [last, setLast] = useState<GyroEvent | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setLast(gyro), GYRO_STOPPED_MS);
    return () => clearTimeout(timer);
  }, [gyro]);
  return gyro !== null && last === gyro;
}

/** The only part of this panel that gyro samples render again. */
function Gyro({ lab }: { lab: LabController }) {
  const gyro = useLab(lab, (state) => state.gyro);
  const rate = useLab(lab, gyroRate);
  const stopped = useStopped(gyro);
  const supported = useLab(lab, (state) => state.connection.info?.capabilities.gyro ?? null);
  if (!gyro) {
    return (
      <>
        <h3>Gyro</h3>
        <p>{supported === false ? "This cube has no gyro." : "No gyro data yet."}</p>
      </>
    );
  }
  const { quaternion, angularVelocity } = gyro;
  return (
    <>
      <h3>Gyro</h3>
      <div data-testid="gyro">
        <dl className="lab-axes">
          {(["x", "y", "z", "w"] as const).map((axis) => (
            <Fact key={axis} name={axis} value={quaternion[axis].toFixed(2)} />
          ))}
        </dl>
        <p>
          Speed{" "}
          {angularVelocity
            ? (["x", "y", "z"] as const).map((axis) => `${axis} ${angularVelocity[axis].toFixed(1)}`).join(", ")
            : "not reported"}
          {stopped ? ". No new samples now" : rate !== null && `. About ${rate} samples a second`}
        </p>
      </div>
    </>
  );
}

function Details({ lab }: { lab: LabController }) {
  const info = useLab(lab, (state) => state.connection.info);
  if (!info) return null;
  const { gyro, battery, commands } = info.capabilities;
  const yesNo = (value: boolean) => (value ? "Yes" : "No");
  return (
    <details className="lab-details">
      <summary>Cube details</summary>
      <dl className="lab-facts">
        <Fact name="Protocol" value={info.protocol ?? "Not known"} />
        <Fact name="Hardware version" value={info.hardwareVersion ?? "Not known"} />
        <Fact name="Software version" value={info.softwareVersion ?? "Not known"} />
        <Fact name="Has a gyro" value={yesNo(gyro)} />
        <Fact name="Reports battery" value={yesNo(battery)} />
        <Fact name="Can be asked for its state" value={yesNo(commands.requestFacelets)} />
      </dl>
    </details>
  );
}

const TURN_NAMES = { U: "up", R: "right", F: "front", D: "down", L: "left", B: "back" } as const;

/** Turns the face that is there in the picture, whatever the cube calls it. */
export function TurnPad({ lab, holding }: HeldProps) {
  const { hold } = useHold(holding);
  return (
    <div className="lab-turns" role="group" aria-label="Turn the simulated cube">
      {(["", "'"] as const).flatMap((prime) =>
        FACES.map((face) => (
          <button
            key={face + prime}
            type="button"
            aria-label={`${face}${prime}, ${TURN_NAMES[face]} face ${prime ? "anticlockwise" : "clockwise"}`}
            onClick={() => hold && lab.actions.turnSimulatedCube(turnAsReported(`${face}${prime}`, hold))}
          >
            {face}
            {prime}
          </button>
        )),
      )}
    </div>
  );
}
