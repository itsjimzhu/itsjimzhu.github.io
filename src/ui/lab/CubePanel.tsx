import { memo, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { turnAsHeld, turnAsReported } from "../../algs/view";
import type { HoldController } from "../../app/holdTypes";
import type { LabController, LabState } from "../../app/types";
import type { DeviceKind } from "../../device/types";
import { SOLVED_FACELETS } from "../../cube/facelets";
import { FACES } from "../../cube/moves";
import { Cube3D } from "../cube/Cube3D";
import { CubePicture } from "../cube/CubePicture";
import { readLook, writeLook, type Look } from "../cube/look";
import { CubeMotion } from "../cube/motion";
import { holdText } from "../library/colours";
import { feedGyro, useGyroStatus, useLiveText } from "./gyro";
import { HoldLine, HoldPart, useHold } from "./HoldPart";
import { MacHelp } from "./MacPrompt";
import { useLab } from "./useLab";

interface CubePanelProps {
  lab: LabController;
  holding: HoldController;
  choosingHold: boolean;
  onChooseHold: (open: boolean) => void;
  onForgetMac: () => void;
  /** At the bottom. */
  children?: ReactNode;
}

export const CubePanel = memo(function CubePanel({ lab, holding, choosingHold, onChooseHold, onForgetMac, children }: CubePanelProps) {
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
      {children}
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
  const lastTurn = useLab(lab, (state) => state.cube.lastMove?.move ?? null);
  const trusted = facelets !== null && sure;
  let caption = "No cube state yet";
  if (facelets) caption = trusted ? PICTURE_OF[kind ?? "bluetooth"] : "! Last known state. It may be wrong.";
  if (trusted && facelets === SOLVED_FACELETS) caption += ": solved";

  const [look, setLook] = useState(readLook);
  // It stays while the flat picture is shown, so that the cube is not lost by a look at that.
  const [motion] = useState(() => new CubeMotion());
  const gyro = useGyroStatus(lab);
  useEffect(() => feedGyro(lab, motion), [lab, motion]);
  // Here too, because one chosen while the flat picture is shown counts from that moment.
  useLayoutEffect(() => motion.setHold(hold), [motion, hold]);
  useEffect(() => motion.setFollowing(look.follow), [motion, look.follow]);
  const change = (changes: Partial<Look>) => {
    const next = { ...look, ...changes };
    setLook(next);
    writeLook(next);
  };
  const flat = look.view === "flat";
  const follows = !flat && look.follow && gyro !== "none";
  return (
    <>
      <figure className="lab-picture" data-trusted={trusted}>
        {flat ? <CubePicture facelets={facelets} hold={hold} /> : <Cube3D facelets={facelets} hold={hold} lastTurn={lastTurn} motion={motion} />}
        <figcaption>
          {caption}
          {hold && !follows && <HoldLine hold={hold} compare={facelets !== null && kind === "bluetooth"} />}
          {hold && follows && (
            <span className="lab-small">
              {gyro === "stopped" ? "The gyro has stopped, so the picture stands still." : "Its position is approximate."} Wrong? Put {holdText(hold)}, then tap Reset.
            </span>
          )}
        </figcaption>
      </figure>
      <div className="lab-look" role="group" aria-label="Picture of the cube">
        <button type="button" onClick={() => change({ view: flat ? "3d" : "flat" })}>
          {flat ? "3D cube" : "Flat picture"}
        </button>
        {!flat && gyro !== "none" && (
          <button type="button" aria-pressed={look.follow} onClick={() => change({ follow: !look.follow })}>
            Follow my hands
          </button>
        )}
        {!flat && (
          <button type="button" onClick={() => motion.reset()}>
            Reset
          </button>
        )}
      </div>
    </>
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

/** Gyro samples change the numbers here, but nothing is rendered again for them. */
function Gyro({ lab }: { lab: LabController }) {
  const status = useGyroStatus(lab);
  const supported = useLab(lab, (state) => state.connection.info?.capabilities.gyro ?? null);
  if (status === "none") {
    return (
      <>
        <h3>Gyro</h3>
        <p>{supported === false ? "This cube has no gyro." : "No gyro data yet."}</p>
      </>
    );
  }
  return (
    <>
      <h3>Gyro</h3>
      <div data-testid="gyro">
        <dl className="lab-axes">
          {(["x", "y", "z", "w"] as const).map((axis) => (
            <div key={axis}>
              <dt>{axis}</dt>
              <LiveNumber lab={lab} axis={axis} />
            </div>
          ))}
        </dl>
        <GyroSpeed lab={lab} stopped={status === "stopped"} />
      </div>
    </>
  );
}

function LiveNumber({ lab, axis }: { lab: LabController; axis: "x" | "y" | "z" | "w" }) {
  return <dd ref={useLiveText(lab, () => lab.getState().gyro?.quaternion[axis].toFixed(2) ?? "")} />;
}

function GyroSpeed({ lab, stopped }: { lab: LabController; stopped: boolean }) {
  const line = useLiveText<HTMLParagraphElement>(lab, () => {
    const state = lab.getState();
    const velocity = state.gyro?.angularVelocity;
    const rate = gyroRate(state);
    const speed = velocity ? (["x", "y", "z"] as const).map((axis) => `${axis} ${velocity[axis].toFixed(1)}`).join(", ") : "not reported";
    return `Speed ${speed}${stopped ? ". No new samples now" : rate !== null ? `. About ${rate} samples a second` : ""}`;
  });
  return <p ref={line} />;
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
