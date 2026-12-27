import { useCallback, useEffect, useState } from "react";
import type { Tab } from "../ui/timer/TimerScreens";
import { AddPage } from "./adding/AddPage";
import { LabPage } from "./LabPage";
import { LibraryPage } from "./library/LibraryPage";
import { NeedsCube, NeedsDatabase } from "./Needs";
import { isTimer, usePages } from "./pages";
import { recall, remember } from "./remembered";
import { Shared } from "./shared";
import { StatisticsPage } from "./statistics/StatisticsPage";
import { TAB_KEY, TimerPage } from "./TimerPage";

/** The home page and the others. It owns what they share, so the cube stays connected between them. */
export function App() {
  const [shared] = useState(() => new Shared());
  /** Kept here, so that the home page is as he left it. */
  const [tab, setTab] = useState(() => recall<Tab>(TAB_KEY, ["solve", "algs"], "solve"));
  const chooseTab = useCallback((next: Tab) => {
    setTab(next);
    remember(TAB_KEY, next);
  }, []);
  /** Back closes the address prompt first, on every page. */
  const closePrompt = useCallback(() => {
    const lab = shared.getState().cube?.lab;
    if (!lab?.getState().macPrompt) return true;
    lab.actions.cancelMac();
    return false;
  }, [shared]);
  const pages = usePages(closePrompt);
  const { page, leave, leaveAnyway, goTo, beforeLeave } = pages;
  const exit = { leave, leaveAnyway, goTo, beforeLeave };

  // These addresses are about one tab, and back then stays on it.
  useEffect(() => {
    if (page === "practice") chooseTab("algs");
    if (page === "solve") chooseTab("solve");
  }, [page, chooseTab]);

  // Opening something on the home page does not leave it.
  const place = isTimer(page) ? "home" : page;
  useEffect(() => {
    shared.setCubeUsed(place !== "algorithms" && place !== "statistics");
    return () => shared.leavePage();
  }, [shared, place]);
  useEffect(() => shared.followFreezing(), [shared]);
  useEffect(() => () => shared.close(), [shared]);

  switch (page) {
    case "lab":
      return (
        <NeedsCube shared={shared} title="Smart Cube Lab" leave={leave}>
          {(cube) => <LabPage {...cube} {...exit} holding={shared.hold} />}
        </NeedsCube>
      );
    case "algorithms":
      return (
        <NeedsDatabase shared={shared} title="Algorithms" leave={leave}>
          {(db) => <LibraryPage db={db} {...exit} />}
        </NeedsDatabase>
      );
    case "statistics":
      return (
        <NeedsDatabase shared={shared} title="Statistics" leave={leave}>
          {(db) => <StatisticsPage db={db} {...exit} />}
        </NeedsDatabase>
      );
    case "add": {
      const title = "Add an algorithm";
      return (
        <NeedsDatabase key={page} shared={shared} title={title} leave={leave}>
          {(db) => (
            <NeedsCube shared={shared} title={title} leave={leave}>
              {(cube) => <AddPage db={db} {...cube} {...exit} />}
            </NeedsCube>
          )}
        </NeedsDatabase>
      );
    }
    default:
      return <TimerPage shared={shared} pages={pages} tab={tab} onTab={chooseTab} />;
  }
}
