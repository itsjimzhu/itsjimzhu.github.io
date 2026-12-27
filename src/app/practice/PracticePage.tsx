import { useEffect, useState, useSyncExternalStore } from "react";
import { askToKeepData } from "../../storage/database";
import { PracticeScreens } from "../../ui/practice/PracticeScreens";
import { caseIn } from "../adding/wanted";
import type { PageProps } from "../page";
import { detailHere } from "../pages";
import { Practice } from "./controller";
import { sayPairs } from "./speech";

/** Choosing pairs and drilling them. Everything in it is made when it opens and ended when it goes. */
export function PracticePage(props: PageProps) {
  const { db, cube, lab } = props;
  const [only] = useState(() => caseIn(detailHere()));
  const [practice, setPractice] = useState<Practice | null>(null);
  useEffect(() => {
    const opened = new Practice({
      db,
      cube,
      lab,
      clock: {
        now: () => performance.now(),
        setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
        clearTimeout: (id) => window.clearTimeout(id),
      },
      wallClock: () => new Date(),
      app: { version: __APP_VERSION__, commit: import.meta.env.VITE_BUILD_SHA ?? null },
      storage: () => localStorage,
      seed: () => Math.floor(Math.random() * 2 ** 32),
      askToKeepData,
      only,
      builtIn: true,
    });
    const look = () => opened.setHidden(document.hidden);
    look();
    document.addEventListener("visibilitychange", look);
    opened.actions.refresh();
    const stopSaying = "speechSynthesis" in window ? sayPairs(opened, window.speechSynthesis) : null;
    setPractice(opened);
    return () => {
      stopSaying?.();
      document.removeEventListener("visibilitychange", look);
      opened.close();
    };
  }, [db, cube, lab, only]);
  return practice && <Open practice={practice} {...props} />;
}

function Open({ practice, lab, leave, leaveAnyway, beforeLeave }: PageProps & { practice: Practice }) {
  const [asking, setAsking] = useState(false);
  const isUnsaved = useSyncExternalStore(practice.subscribe, () => practice.getState().saving.waiting > 0);
  useEffect(
    () =>
      beforeLeave(() => {
        const { stage, setup, saving } = practice.getState();
        // Back ends the drill first, so that he sees how it went, and closes what is open.
        if (stage === "drill") practice.actions.finish();
        else if (stage === "setup" && setup.changingHold) practice.actions.changeHold(false);
        else if (saving.waiting > 0) setAsking(true);
        else return true;
        return false;
      }),
    [practice, beforeLeave],
  );
  // For a reload or closing the tab. The browser chooses the words.
  useEffect(() => {
    if (!isUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isUnsaved]);
  return <PracticeScreens practice={practice} lab={lab} leave={leave} asking={asking} stay={() => setAsking(false)} leaveAnyway={leaveAnyway} />;
}
