import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { askToKeepData } from "../../storage/database";
import { PracticeScreens } from "../../ui/practice/PracticeScreens";
import { caseIn } from "../adding/wanted";
import type { PageProps } from "../page";
import { detailHere, isTimer, type PageName, type Pages } from "../pages";
import { Practice } from "./controller";
import { sayPairs } from "./speech";

type PracticePageProps = PageProps & Pick<Pages, "page" | "open"> & {
  /** Told whether a round is on the screen, which then has it for itself. */
  onRound: (inRound: boolean) => void;
};

/** Alg training, on the home page. Everything in it is made when it opens and ended when it goes. */
export function PracticePage(props: PracticePageProps) {
  const { db, cube, lab } = props;
  const [only] = useState(() => caseIn(detailHere()));
  // "speed", or "compare" with the ids of two algorithms.
  const [drill] = useState(() => location.hash.split("/").slice(2));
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
      speed: drill[0] === "speed" || drill[0] === "compare",
      compare: drill[0] === "compare" ? drill.slice(1) : null,
      builtIn: true,
    });
    const look = () => opened.setHidden(document.hidden);
    look();
    document.addEventListener("visibilitychange", look);
    opened.actions.refresh();
    if ("speechSynthesis" in window) sayPairs(opened, window.speechSynthesis);
    setPractice(opened);
    return () => {
      document.removeEventListener("visibilitychange", look);
      opened.close();
    };
  }, [db, cube, lab, only, drill]);
  return practice && <Open practice={practice} {...props} />;
}

function Open({ practice, lab, page, open, leaveAnyway, beforeLeave, onRound }: PracticePageProps & { practice: Practice }) {
  /** The page he wanted to go to, while he is asked whether to lose what is not saved. */
  const [asking, setAsking] = useState<PageName | null>(null);
  const sure = useRef(false);
  const isUnsaved = useSyncExternalStore(practice.subscribe, () => practice.getState().saving.waiting > 0);
  const inRound = useSyncExternalStore(practice.subscribe, () => practice.getState().stage === "drill");
  /** Something that back should close first. */
  const isOpen = useSyncExternalStore(practice.subscribe, () => practice.getState().stage !== "setup" || practice.getState().setup.changingHold);

  // Before the first paint, so that the menu is not seen for a moment.
  useLayoutEffect(() => {
    onRound(inRound);
    return () => onRound(false);
  }, [inRound, onRound]);

  // While something is open the address is #practice, so that back does not close the app.
  const wentThere = useRef(false);
  useEffect(() => {
    if (isOpen && page === "home") {
      wentThere.current = true;
      open("practice");
    }
    if (isOpen) return;
    if (page === "practice" && wentThere.current) leaveAnyway();
    wentThere.current = false;
  }, [isOpen, page, open, leaveAnyway]);

  useEffect(
    () =>
      beforeLeave((to) => {
        const { stage, setup, saving } = practice.getState();
        if (to === "home" && page === "practice") {
          // Back ends the drill first, so that he sees how it went, and closes what is open.
          if (stage === "drill") {
            practice.actions.finish();
            return false;
          }
          practice.actions.toSetup();
          if (setup.changingHold) practice.actions.changeHold(false);
        }
        // This is still there then.
        if (isTimer(to) || sure.current || saving.waiting === 0) return true;
        setAsking(to);
        return false;
      }),
    [practice, page, beforeLeave],
  );
  // For a reload or closing the tab. The browser chooses the words.
  useEffect(() => {
    if (!isUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isUnsaved]);

  const loseIt = () => {
    sure.current = true;
    open(asking!);
  };
  return <PracticeScreens practice={practice} lab={lab} asking={asking !== null} stay={() => setAsking(null)} leaveAnyway={loseIt} />;
}
