import { useRef, useState } from "react";
import type { LibraryController, PieceKind } from "../../app/libraryTypes";
import { useDoubleTapGuard } from "../lab/taps";
import { BackupScreen } from "./BackupScreen";
import { Browse } from "./Browse";
import { useVisibleHeight } from "./height";
import { ImportScreen } from "./ImportScreen";
import { LeavingProvider, useGoHome, type LibraryExit } from "./leaving";
import { MessageBar, many, useLibrary } from "./parts";
import { SettingsScreen } from "./SettingsScreen";
import "../cube/cube.css";
import "../lab/lab.css";
import "./library.css";

const TABS = { algorithms: "Algorithms", sheet: "Import", settings: "Settings", backup: "Backup" } as const;
export type Tab = keyof typeof TABS;

/** To show just one pair. `onBack` is for back and "Back to the list". */
export interface OnlyPair {
  case: string;
  kind: PieceKind;
  onBack: () => void;
}

interface LibraryScreensProps extends LibraryExit {
  library: LibraryController;
  /** Goes to the page for adding one by doing it, for this case or for any. */
  addOnCube: (name: string | null) => void;
  /** Goes to a speed drill of this case, or to one that compares two of its algorithms, by id. */
  speedDrill: (name: string, compare?: readonly string[]) => void;
  opensWith?: Tab;
  only?: OnlyPair;
}

/**
 * Algorithms, sheet import, settings and backups. It fills the height of the screen, so
 * give it the whole page. What is tapped often is at the bottom, within reach of a thumb.
 */
export function LibraryScreens({ library, leaveAnyway, beforeLeave, addOnCube, speedDrill, opensWith, only }: LibraryScreensProps) {
  const { status } = useLibrary(library);
  return (
    <LeavingProvider leaveAnyway={leaveAnyway} beforeLeave={beforeLeave} active={status !== "closed"}>
      <Sections library={library} addOnCube={addOnCube} speedDrill={speedDrill} opensWith={opensWith} only={only} />
    </LeavingProvider>
  );
}

function Sections({ library, addOnCube, speedDrill, opensWith = "algorithms", only }: Pick<LibraryScreensProps, "library" | "addOnCube" | "speedDrill" | "opensWith" | "only">) {
  const goHome = useGoHome();
  const [tab, setTab] = useState<Tab>(opensWith);
  const [kind, setKind] = useState<PieceKind>(only?.kind ?? "corner");
  const { status, trouble, message, busy, pairs, backup } = useLibrary(library);
  const page = useRef<HTMLDivElement>(null);
  useVisibleHeight(page);
  const guard = useDoubleTapGuard();

  const go = (to: Tab) => {
    library.actions.dismissMessage();
    setTab(to);
  };
  const dock = (
    <nav className="lab-tabs" aria-label="Sections">
      {Object.entries(TABS).map(([name, text]) => (
        <button key={name} type="button" aria-current={name === tab ? "page" : undefined} onClick={() => go(name as Tab)}>
          {text}
        </button>
      ))}
    </nav>
  );
  const bar = <MessageBar library={library} />;
  const without = pairs.corner.without + pairs.edge.without;

  return (
    <div className="lab library" ref={page} onClickCapture={guard}>
      <div className="lab-screen" inert={status === "closed"} aria-busy={busy}>
        <header className="lab-header">
          <div className="lab-top">
            <div className="library-heading">
              <h1>{TABS[tab]}</h1>
              {status === "ready" && (
                <p>{busy ? "Working…" : `${many(backup.counts.algorithms, "algorithm")} saved. ${many(without, "pair")} without one.`}</p>
              )}
            </div>
            <button type="button" aria-label="Home, leave Algorithms" onClick={goHome}>
              <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
                <path d="M3 11.5 12 4l9 7.5M6 9.5V20h12V9.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </header>
        {status === "loading" && <p className="library-wait" role="status">Loading your algorithms…</p>}
        {status === "failed" && (
          <div className="library-wait" role="alert">
            <p className="lab-warn">! {trouble}</p>
            <p>Nothing was changed. Close the app's other tabs, then reload the page.</p>
            <div className="lab-actions">
              <button type="button" className="lab-primary" onClick={() => library.actions.reload()}>
                Reload the page
              </button>
            </div>
          </div>
        )}
        {(status === "ready" || status === "closed") && (
          <>
            <Browse library={library} hidden={tab !== "algorithms"} kind={kind} onKind={setKind} onGo={go} bar={bar} tabs={dock} addOnCube={addOnCube} speedDrill={speedDrill} only={only} />
            {tab === "sheet" && (
              <ImportScreen
                library={library}
                bar={bar}
                tabs={dock}
                onSee={(saved) => {
                  setKind(saved);
                  go("algorithms");
                }}
                onGo={go}
              />
            )}
            {tab === "settings" && <SettingsScreen library={library} bar={bar} tabs={dock} />}
            {tab === "backup" && <BackupScreen library={library} bar={bar} tabs={dock} />}
          </>
        )}
      </div>
      {/* Always here, because screen readers can miss one that is added together with its text. */}
      <div className="lab-hidden" role="alert" aria-label="Problem">
        {message?.kind === "problem" && <p key={message.id}>{message.text}</p>}
      </div>
      <div className="lab-hidden" role="status" aria-label="Message">
        {message?.kind === "info" && <p key={message.id}>{message.text}</p>}
      </div>
      {status === "closed" && (
        <div className="lab-backdrop library-bottom">
          <div className="lab-dialog" role="alertdialog" aria-modal="true" aria-labelledby="library-closed" aria-describedby="library-closed-why">
            <h2 id="library-closed">Reload the page to carry on</h2>
            <p id="library-closed-why">
              {trouble} This happens when another tab updates the app, or when this site's data is cleared. Nothing can be
              saved until then.
            </p>
            <div className="lab-actions">
              <button type="button" className="lab-primary" autoFocus onClick={() => library.actions.reload()}>
                Reload the page
              </button>
              <button type="button" onClick={goHome}>
                Home
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
