import { useEffect, useState, useSyncExternalStore, type MouseEvent } from "react";
import { DOUBLE_TAP_MS } from "../ui/lab/taps";
import { CubeButton, CubeSheet, Menu, MenuButton, Tabs, type Tab } from "../ui/timer/TimerScreens";
import { NeedsCube, NeedsDatabase } from "./Needs";
import type { Pages } from "./pages";
import { PracticePage } from "./practice/PracticePage";
import type { Shared } from "./shared";
import { SolvePage } from "./solving/SolvePage";

/** The tab that he used last. */
export const TAB_KEY = "smart-cube-trainer:tab";

interface TimerPageProps {
  shared: Shared;
  pages: Pages;
  tab: Tab;
  onTab: (tab: Tab) => void;
}

/** The home page: solving, or alg training, with everything else in the menu. During a round only that is shown. */
export function TimerPage({ shared, pages, tab, onTab }: TimerPageProps) {
  const { page, open, leaveAnyway, arrivedHomeAt } = pages;
  const { cube } = useSyncExternalStore(shared.subscribe, shared.getState);
  const [inRound, setInRound] = useState(false);
  useEffect(() => {
    shared.inRound = inRound;
    return () => void (shared.inRound = false);
  }, [shared, inRound]);
  const isAlgs = tab === "algs" || page === "practice";
  const menuOpen = page === "menu";
  const cubeOpen = page === "cube";
  useEffect(() => shared.needCube(), [shared]);

  /** The second tap of a double tap on another page was not meant for what is here now. */
  function dropSecondTap(event: MouseEvent) {
    // `detail` is 0 for a key press.
    if (event.detail === 0 || performance.now() - arrivedHomeAt() > DOUBLE_TAP_MS) return;
    event.preventDefault();
    event.stopPropagation();
  }
  function choose(next: Tab) {
    onTab(next);
    if (page === "practice") leaveAnyway();
  }

  return (
    <div className="timer" onClickCapture={dropSecondTap}>
      {!inRound && <Menu open={menuOpen} onClose={leaveAnyway} onGo={open} />}
      <div className="timer-main" inert={menuOpen || cubeOpen}>
        {!inRound && (
          <header className="timer-top">
            <div className="timer-bar">
              <MenuButton onOpen={() => open("menu")} />
              {cube && !cubeOpen && <CubeButton lab={cube.lab} onOpen={() => open("cube")} />}
            </div>
            <Tabs tab={isAlgs ? "algs" : "solve"} onTab={choose} />
          </header>
        )}
        {isAlgs ? (
          <NeedsDatabase key="algs" shared={shared} title="Alg training">
            {(db) => (
              <NeedsCube shared={shared} title="Alg training">
                {(parts) => <PracticePage db={db} {...parts} {...pages} onRound={setInRound} />}
              </NeedsCube>
            )}
          </NeedsDatabase>
        ) : (
          <NeedsDatabase key="solve" shared={shared} title="Solve">
            {(db) => (
              <NeedsCube shared={shared} title="Solve">
                {(parts) => <SolvePage db={db} {...parts} {...pages} onRound={setInRound} />}
              </NeedsCube>
            )}
          </NeedsDatabase>
        )}
      </div>
      {cube && !inRound && <CubeSheet lab={cube.lab} open={cubeOpen} onClose={leaveAnyway} />}
    </div>
  );
}
