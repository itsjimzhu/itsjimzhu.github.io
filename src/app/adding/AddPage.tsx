import { useEffect, useState, useSyncExternalStore } from "react";
import { firstUse } from "../../storage/builtIn";
import { askToKeepData } from "../../storage/database";
import { AddScreens } from "../../ui/adding/AddScreens";
import type { PageProps } from "../page";
import { detailHere } from "../pages";
import { Adding } from "./controller";
import { caseIn, detailOf } from "./wanted";

/** Adding an algorithm by doing it on the cube. Everything in it is made when it opens and ended when it goes. */
export function AddPage(props: PageProps) {
  const { db, cube, lab } = props;
  const [wanted] = useState(() => caseIn(detailHere()));
  const [adding, setAdding] = useState<Adding | null>(null);
  useEffect(() => {
    const opened = new Adding({
      db,
      cube,
      lab,
      clock: {
        now: () => performance.now(),
        setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
        clearTimeout: (id) => window.clearTimeout(id),
      },
      wanted,
      askToKeepData,
    });
    // Another tab may have changed something.
    const look = () => {
      if (!document.hidden) opened.actions.refresh();
    };
    document.addEventListener("visibilitychange", look);
    opened.actions.refresh();
    // Before he adds one, because the built-in ones only go into an empty list. The page need not wait for it.
    let left = false;
    void firstUse(db).then(({ putIn }) => {
      if (putIn && !left) opened.actions.refresh();
    });
    setAdding(opened);
    return () => {
      left = true;
      document.removeEventListener("visibilitychange", look);
      opened.close();
    };
  }, [db, cube, lab, wanted]);
  return adding && <Open adding={adding} {...props} />;
}

function Open({ adding, lab, leave, leaveAnyway, goTo, beforeLeave }: PageProps & { adding: Adding }) {
  const isUnsaved = useSyncExternalStore(adding.subscribe, () => adding.isUnsaved);
  useEffect(() => beforeLeave(() => adding.mayLeave()), [adding, beforeLeave]);
  // For a reload or closing the tab. The browser chooses the words.
  useEffect(() => {
    if (!isUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isUnsaved]);
  return (
    <AddScreens
      adding={adding}
      lab={lab}
      leave={leave}
      leaveAnyway={leaveAnyway}
      practise={(pair) => goTo("practice", detailOf(pair.case))}
    />
  );
}
