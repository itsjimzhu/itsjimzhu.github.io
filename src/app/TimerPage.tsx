import { useEffect, useState, useSyncExternalStore, type MouseEvent } from "react";
import { DOUBLE_TAP_MS } from "../ui/lab/taps";
import { CubeButton, CubeSheet, Menu, MenuButton, SolveScreen, Tabs, type Tab } from "../ui/timer/TimerScreens";
import { NeedsCube, NeedsDatabase } from "./Needs";
import type { Pages } from "./pages";
import { PracticePage } from "./practice/PracticePage";
import type { Shared } from "./shared";

/** The tab that the app opens with. "solve" once there are solves. */
export const OPENS_WITH: Tab = "algs";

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
  const isAlgs = tab === "algs" || page === "practice";
  const menuOpen = page === "menu";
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
      <div className="timer-main" inert={menuOpen}>
        {!inRound && (
          <header className="timer-top">
            <div className="timer-bar">
              <MenuButton onOpen={() => open("menu")} />
              {cube && page !== "cube" && <CubeButton lab={cube.lab} onOpen={() => open("cube")} />}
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
          <NeedsCube key="solve" shared={shared} title="Solve">
            {({ lab }) => <Solve shared={shared} lab={lab} />}
          </NeedsCube>
        )}
      </div>
      {cube && !inRound && <CubeSheet lab={cube.lab} open={page === "cube"} onClose={leaveAnyway} />}
    </div>
  );
}

function Solve({ shared, lab }: { shared: Shared; lab: Parameters<typeof SolveScreen>[0]["lab"] }) {
  useEffect(() => shared.hold.follow(), [shared]);
  return <SolveScreen lab={lab} holding={shared.hold} />;
}
