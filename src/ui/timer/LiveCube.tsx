import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { Hold } from "../../algs/hold";
import type { LabController } from "../../app/types";
import { Cube3D } from "../cube/Cube3D";
import { CubeMotion, type Dragged } from "../cube/motion";
import { useLab } from "../lab/useLab";

export const ANGLE_KEY = "smart-cube-trainer:angle";
const NOT_TURNED: Dragged = { sideways: 0, down: 0 };
/** In degrees. Less than this is the slip of a tap. */
const SLIP = 8;

/**
 * How he left the cube, in this browser. After a change of the solving orientation it does not count
 * any more. One from before the orientation was kept with it does. `localStorage` can throw as soon as it is read.
 */
function readAngle(hold: Hold | null): Dragged {
  try {
    const { sideways, down, top, front } = JSON.parse(localStorage.getItem(ANGLE_KEY)!);
    if (top && (top !== hold?.top || front !== hold?.front)) return NOT_TURNED;
    return Number.isFinite(sideways) && Number.isFinite(down) ? { sideways, down } : NOT_TURNED;
  } catch {
    return NOT_TURNED;
  }
}

/**
 * The connected cube, standing in the solving orientation or as he dragged it. That changes only
 * the picture. It does not follow the gyro. A tap on it is for what is around it: see press.tsx.
 */
export function LiveCube({ lab, hold }: { lab: LabController; hold: Hold | null }) {
  const facelets = useLab(lab, ({ cube }) => cube.current?.facelets ?? null);
  const lastTurn = useLab(lab, ({ cube }) => cube.lastMove?.move ?? null);
  const [motion] = useState(() => new CubeMotion());
  const [subscribe] = useState(() => (listener: () => void) => motion.subscribe(listener));
  const isTurned = useSyncExternalStore(subscribe, () => motion.dragged.sideways !== 0 || motion.dragged.down !== 0);
  const leaveAt = (angle: Dragged) => {
    motion.place(angle);
    try {
      localStorage.setItem(ANGLE_KEY, JSON.stringify({ ...angle, ...hold }));
    } catch {
      // Then it is only forgotten when the page goes.
    }
  };
  // After Cube3D has set the hold, which puts the cube back.
  useLayoutEffect(() => {
    if (hold) leaveAt(readAngle(hold));
  }, [motion, hold]);
  const drop = () => {
    const [before, now] = [readAngle(hold), motion.dragged];
    const isSlip = Math.hypot(now.sideways - before.sideways, now.down - before.down) < SLIP;
    leaveAt(isSlip ? before : now);
  };
  return (
    <>
      <Cube3D facelets={facelets} hold={hold} lastTurn={lastTurn} motion={motion} onDrop={drop} />
      {isTurned && (
        <button type="button" className="timer-reset" aria-label="Reset the cube's picture" onClick={() => leaveAt(NOT_TURNED)}>
          Reset
        </button>
      )}
    </>
  );
}
