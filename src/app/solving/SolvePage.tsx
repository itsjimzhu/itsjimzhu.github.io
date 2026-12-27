import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { SolveScreens } from "../../ui/timer/SolveScreens";
import type { PageProps } from "../page";
import type { Pages } from "../pages";
import { isRunning } from "../solvingTypes";
import { Solving } from "./controller";

type SolvePageProps = PageProps & Pick<Pages, "page" | "open"> & {
  /** Told whether the clock runs. The solve then has the screen for itself. */
  onRound: (running: boolean) => void;
};

/** Timed solves, on the home page. */
export function SolvePage(props: SolvePageProps) {
  const { db, cube, lab } = props;
  const [solving, setSolving] = useState<Solving | null>(null);
  useEffect(() => {
    const opened = new Solving({
      db,
      cube,
      lab,
      now: () => performance.now(),
      wallClock: () => new Date(),
      app: { version: __APP_VERSION__, commit: import.meta.env.VITE_BUILD_SHA ?? null },
    });
    setSolving(opened);
    return () => opened.close();
  }, [db, cube, lab]);
  return solving && <Open solving={solving} {...props} />;
}

function Open({ solving, lab, page, open, leaveAnyway, beforeLeave, onRound }: SolvePageProps & { solving: Solving }) {
  const running = useSyncExternalStore(solving.subscribe, () => isRunning(solving.getState()));
  // Before the first paint, so that the menu is not seen for a moment.
  useLayoutEffect(() => {
    onRound(running);
    return () => onRound(false);
  }, [running, onRound]);
  // While the clock runs the address is #solve, so that back ends the solve and does not close the app.
  useEffect(() => {
    if (running && page === "home") open("solve");
    if (!running && page === "solve") leaveAnyway();
  }, [running, page, open, leaveAnyway]);
  useEffect(
    () =>
      beforeLeave((to) => {
        if (to !== "solve") solving.actions.giveUp();
        return true;
      }),
    [solving, beforeLeave],
  );
  return <SolveScreens solving={solving} lab={lab} blocked={page === "cube"} onConnect={() => open("cube")} />;
}
