import { useEffect, useMemo, useState } from "react";
import { Lab } from "../ui/lab/Lab";
import type { LabExit } from "../ui/lab/LeavePrompt";
import { hasUnsavedRecording } from "./lab";
import type { CubeParts, PageExit } from "./page";

/** The Lab asks before a recording is lost. A connected cube stays connected after it. */
export function LabPage({ lab, leave, leaveAnyway, beforeLeave }: CubeParts & PageExit) {
  const [asking, setAsking] = useState(false);

  useEffect(
    () =>
      beforeLeave(() => {
        if (!hasUnsavedRecording(lab.getState())) return true;
        setAsking(true);
        return false;
      }),
    [lab, beforeLeave],
  );

  const exit = useMemo<LabExit>(() => ({ leave, asking, stay: () => setAsking(false), leaveAnyway }), [leave, asking, leaveAnyway]);
  return <Lab lab={lab} exit={exit} />;
}
