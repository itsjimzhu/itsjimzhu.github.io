import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { CubeConnection } from "../ui/lab/CubeConnection";
import { DOUBLE_TAP_MS } from "../ui/lab/taps";
import { DeploymentCheck } from "../ui/DeploymentCheck";
import { ComingPage } from "./ComingPage";
import { HomeCube } from "./HomeCube";
import { LabPage } from "./LabPage";
import { LibraryPage } from "./library/LibraryPage";
import { NeedsCube, NeedsDatabase } from "./Needs";
import { usePages, type PageName, type Pages } from "./pages";
import { PracticePage } from "./practice/PracticePage";
import { Shared } from "./shared";

/** Home and the pages. It owns what they share, so the cube stays connected between them. */
export function App() {
  const [shared] = useState(() => new Shared());
  /** Back closes the address prompt first, on every page. */
  const closePrompt = useCallback(() => {
    const lab = shared.getState().cube?.lab;
    if (!lab?.getState().macPrompt) return true;
    lab.actions.cancelMac();
    return false;
  }, [shared]);
  const pages = usePages(closePrompt);
  const { page, leave, leaveAnyway, beforeLeave } = pages;
  const exit = { leave, leaveAnyway, beforeLeave };

  useEffect(() => {
    shared.setCubeUsed(page === "lab" || page === "practice" || page === "add");
    return () => shared.leavePage();
  }, [shared, page]);
  useEffect(() => () => shared.close(), [shared]);

  switch (page) {
    case "home":
      return <Home pages={pages} shared={shared} />;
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
    case "practice":
      return (
        <NeedsDatabase key={page} shared={shared} title="Practice" leave={leave}>
          {(db) => (
            <NeedsCube shared={shared} title="Practice" leave={leave}>
              {(cube) => <PracticePage db={db} {...cube} {...exit} />}
            </NeedsCube>
          )}
        </NeedsDatabase>
      );
    case "add": {
      const title = "Add an algorithm";
      return (
        <NeedsDatabase key={page} shared={shared} title={title} leave={leave}>
          {(_db) => (
            <NeedsCube shared={shared} title={title} leave={leave}>
              {/* The real pages take `PageProps`: {...cube} {...exit} db={db} */}
              {({ lab }) => (
                <ComingPage title={title} leave={leave}>
                  <CubeConnection lab={lab} />
                </ComingPage>
              )}
            </NeedsCube>
          )}
        </NeedsDatabase>
      );
    }
  }
}

function Home({ pages, shared }: { pages: Pages; shared: Shared }) {
  const { cube } = useSyncExternalStore(shared.subscribe, shared.getState);
  /** When Disconnect was tapped. The links then move up to where it was. */
  const disconnectedAt = useRef(-Infinity);

  /** The second tap of a double tap, on another page or on Disconnect, was not meant for what is here now. */
  function dropSecondTap(event: MouseEvent) {
    // `detail` is 0 for a key press.
    if (event.detail === 0 || performance.now() - Math.max(pages.arrivedHomeAt(), disconnectedAt.current) > DOUBLE_TAP_MS) return;
    event.preventDefault();
    event.stopPropagation();
  }

  const open = (page: PageName) => (event: MouseEvent) => {
    // Leave opening it in a new tab to the browser.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    pages.open(page);
  };

  return (
    <main onClickCapture={dropSecondTap}>
      <h1>Smart Cube Trainer</h1>
      {cube && <HomeCube lab={cube.lab} onDisconnect={() => (disconnectedAt.current = performance.now())} />}
      <p>
        <a className="big-link" href="#practice" onClick={open("practice")}>
          Practise 3-style
        </a>
      </p>
      <p>Do letter pairs on your cube, one after another.</p>
      <p>
        <a className="big-link" href="#algorithms" onClick={open("algorithms")}>
          Algorithms
        </a>
      </p>
      <p>Import your sheets, look up and edit algorithms, set how you hold the cube, and save a backup.</p>
      <p>
        <a className="big-link" href="#lab" onClick={open("lab")}>
          Open the Smart Cube Lab
        </a>
      </p>
      <p>Connect your cube, watch it move, and record, save and replay tests.</p>
      <DeploymentCheck />
      <p>
        <a href="./mollerz.html" style={{ display: "inline-flex", alignItems: "center", minHeight: "max(44px, 2.75rem)" }}>
          Mollerz memberships
        </a>
      </p>
    </main>
  );
}
