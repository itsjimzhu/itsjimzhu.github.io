import type { Hold } from "../../algs/hold";
import type { LabController } from "../../app/types";
import { Cube3D } from "../cube/Cube3D";
import { useLab } from "../lab/useLab";

/**
 * The connected cube, standing in the solving orientation. It does not follow the gyro, because
 * there is no Reset here, and it cannot be dragged, because a tap on it is for what is around it.
 */
export function LiveCube({ lab, hold }: { lab: LabController; hold: Hold | null }) {
  const facelets = useLab(lab, ({ cube }) => cube.current?.facelets ?? null);
  const lastTurn = useLab(lab, ({ cube }) => cube.lastMove?.move ?? null);
  return <Cube3D facelets={facelets} hold={hold} lastTurn={lastTurn} />;
}
