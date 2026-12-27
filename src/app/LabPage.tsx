import { useEffect, useMemo, useRef, useState } from "react";
import { DeploymentCheck } from "../ui/DeploymentCheck";
import { Lab } from "../ui/lab/Lab";
import type { LabExit } from "../ui/lab/LeavePrompt";
import type { SharedHold } from "./hold";
import { hasUnsavedRecording } from "./lab";
import type { CubeParts, PageExit } from "./page";

const CHECK = <DeploymentCheck />;

/** The Lab asks before a recording is lost. A connected cube stays connected after it. */
export function LabPage({ lab, holding, leave, leaveAnyway, beforeLeave }: CubeParts & PageExit & { holding: SharedHold }) {
  const [asking, setAsking] = useState(false);
  /** Closes what is open in the Lab. Back does that first, and Home does both at once. */
  const open = useRef<(() => void) | null>(null);

  useEffect(() => holding.follow(), [holding]);
  useEffect(
    () =>
      beforeLeave(() => {
        if (open.current) {
          open.current();
          return false;
        }
        if (!hasUnsavedRecording(lab.getState())) return true;
        setAsking(true);
        return false;
      }),
    [lab, beforeLeave],
  );

  const exit = useMemo<LabExit>(
    () => ({
      leave() {
        open.current?.();
        open.current = null;
        leave();
      },
      closeFirst(close) {
        open.current = close;
        return () => void (open.current = null);
      },
      asking,
      stay: () => setAsking(false),
      leaveAnyway,
    }),
    [leave, asking, leaveAnyway],
  );
  return (
    <Lab lab={lab} holding={holding} exit={exit}>
      {CHECK}
    </Lab>
  );
}
