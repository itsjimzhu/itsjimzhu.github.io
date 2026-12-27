import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LibraryController, LibraryState, PairRow, PieceKind } from "../../app/libraryTypes";
import { schemeName } from "../../algs/lettering";
import { OtherBuffers } from "./BuiltInPart";
import { useBack } from "./leaving";
import { PairScreen } from "./PairScreen";
import { Choices, KIND_TEXT, Screen, many, useLibrary } from "./parts";
import { findPairs } from "./search";
import { holdText } from "./colours";
import type { OnlyPair, Tab } from "./LibraryScreens";

interface BrowseProps {
  library: LibraryController;
  hidden: boolean;
  kind: PieceKind;
  onKind: (kind: PieceKind) => void;
  onGo: (tab: Tab) => void;
  bar: ReactNode;
  tabs: ReactNode;
  addOnCube: (name: string | null) => void;
  speedDrill: (name: string, compare?: readonly string[]) => void;
  only?: OnlyPair;
}

/** The list of pairs, and one pair when it is open. The list stays in the page, so it keeps its place. */
export function Browse({ library, hidden, kind, onKind, onGo, bar, tabs, addOnCube, speedDrill, only }: BrowseProps) {
  const state = useLibrary(library);
  const [typed, setTyped] = useState("");
  const [onlyWithout, setOnlyWithout] = useState(false);
  const [open, setOpen] = useState<string | null>(only?.case ?? null);
  const list = state.pairs[kind];
  const { lettering } = state.settings.values;
  const hasNames = schemeName(lettering) === "names";
  // The box keeps up with the typing, even if the list needs a moment.
  const wanted = useDeferredValue(typed);
  const { rows, why } = useMemo(
    () => findPairs(list, kind, lettering, wanted, onlyWithout),
    [list, kind, lettering, wanted, onlyWithout],
  );
  const panel = useRef<HTMLElement>(null);
  const row = open === null ? undefined : list.rows.find((each) => each.case === open);

  const closePair = () => {
    if (only) return only.onBack();
    library.actions.dismissMessage();
    setOpen(null);
  };
  useBack(!hidden && row ? closePair : null);

  /** From the top for a new search. Not when coming back from a pair. */
  const top = () => panel.current?.scrollTo?.(0, 0);
  const lastOpen = useRef<string | null>(null);
  useEffect(() => {
    if (open === null && lastOpen.current) {
      panel.current?.querySelector<HTMLElement>(`[data-case="${lastOpen.current}"]`)?.focus({ preventScroll: true });
    }
    lastOpen.current = open;
  }, [open]);

  return (
    <>
      <Screen
        hidden={hidden || row !== undefined}
        panel={
          <section className="lab-panel" ref={panel} aria-label={`${KIND_TEXT[kind]}, pairs`}>
            {state.builtIn.putIn > 0 && state.builtIn.saved > 0 && <p>The app put in its {state.builtIn.putIn} built-in algorithms. You can edit or remove them.</p>}
            <Notice library={library} state={state} onGo={onGo} />
            <button type="button" onClick={() => addOnCube(null)}>
              Add one by doing it on the cube
            </button>
            {why && <p role="status">{why}</p>}
            <Rows rows={rows} onOpen={setOpen} />
            {list.elsewhere > 0 && (
              <p className="lab-small">
                {many(list.elsewhere, "saved algorithm")} for another {kind} buffer than {list.buffer}. To see them, change the
                buffer under Settings.
              </p>
            )}
          </section>
        }
        dock={
          <>
            {!hidden && !row && bar}
            <Choices
              label="Which pairs"
              options={{ all: "All pairs", none: `Without one: ${list.without}` }}
              value={onlyWithout ? "none" : "all"}
              onChoose={(value) => {
                setOnlyWithout(value === "none");
                top();
              }}
            />
            <div className="library-find">
              <label className="lab-field">
                <span className="lab-hidden">Find a pair by its {hasNames ? "stickers" : "letters"}</span>
                <input
                  type="search"
                  value={typed}
                  placeholder={!hasNames ? "Find AB" : kind === "edge" ? "Find UB" : "Find UBL"}
                  autoComplete="off"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="search"
                  onChange={({ target }) => {
                    setTyped(target.value);
                    top();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && rows.length === 1) setOpen(rows[0].case);
                  }}
                />
              </label>
              <Choices label="Corners or edges" options={KIND_TEXT} value={kind} onChoose={(value) => {
                onKind(value);
                top();
              }} />
            </div>
            {tabs}
          </>
        }
      />
      {!hidden && row && <PairScreen key={row.case} library={library} row={row} buffer={list.buffer} bar={bar} onBack={closePair} addOnCube={addOnCube} speedDrill={speedDrill} />}
    </>
  );
}

const Rows = memo(function Rows({ rows, onOpen }: { rows: readonly PairRow[]; onOpen: (name: string) => void }) {
  return (
    <ul className="library-rows">
      {rows.map((row) => (
        <Row key={row.case} row={row} onOpen={onOpen} />
      ))}
    </ul>
  );
});

const Row = memo(function Row({ row, onOpen }: { row: PairRow; onOpen: (name: string) => void }) {
  const { letters, algorithms, main } = row;
  let text = main ? (main.text ?? "Turns from the cube") : "! No main one chosen";
  if (!algorithms.length) text = "None yet";
  return (
    <li>
      <button type="button" data-case={row.case} data-empty={!algorithms.length} onClick={() => onOpen(row.case)}>
        <strong>{letters}</strong>
        <span>
          {text}
          {algorithms.length > 1 && <small>{algorithms.length} algorithms</small>}
        </span>
      </button>
    </li>
  );
});

/** One at a time, the most important first. */
function Notice({ library, state, onGo }: { library: LibraryController; state: LibraryState; onGo: (tab: Tab) => void }) {
  const { settings, backup, builtIn } = state;
  const putIn = (
    <button key="built-in" type="button" onClick={() => void library.actions.addBuiltIn("fill")}>
      Put in {builtIn.fill}
    </button>
  );
  const { hold } = settings.values;
  const go = (tab: Tab, text: string) => (
    <button key="go" type="button" onClick={() => onGo(tab)}>
      {text}
    </button>
  );
  if (settings.damaged.length) {
    return (
      <div className="lab-warn library-notice">
        <p>! A saved setting is damaged, so the usual one is used instead. Choose it again under Settings.</p>
        <div className="lab-actions">{go("settings", "Open Settings")}</div>
      </div>
    );
  }
  if (!backup.counts.algorithms) {
    return (
      <div className="library-notice">
        {builtIn.problem && <p className="lab-warn">! {builtIn.problem}</p>}
        <p>Your list is empty. {builtIn.fill > 0 && "Put in the built-in algorithms. "}You can also import a sheet, load a backup, or tap a pair to type one.</p>
        <OtherBuffers builtIn={builtIn} />
        <div className="lab-actions">
          {builtIn.fill > 0 && putIn}
          {go("sheet", "Import a sheet")}
          <button type="button" onClick={() => onGo("backup")}>Load a backup</button>
        </div>
      </div>
    );
  }
  if (builtIn.offered && builtIn.fill > 0) {
    return (
      <div className="library-notice">
        <p>The app comes with algorithms, also for {many(builtIn.fill, "pair")} that you have none for. Yours stay as they are.</p>
        <div className="lab-actions">
          {putIn}
          <button type="button" onClick={() => void library.actions.declineBuiltIn()}>
            No thanks
          </button>
        </div>
      </div>
    );
  }
  if (!settings.chosen.includes("hold")) {
    return (
      <div className="library-notice">
        <p>
          The app assumes this solving orientation: {holdText(hold)}. If that is wrong, every pair will be judged wrong.
        </p>
        <div className="lab-actions">{go("settings", "Check it under Settings")}</div>
      </div>
    );
  }
  if (!backup.due) return null;
  return (
    <div className="library-notice">
      <p>{backup.lastAt ? "There are changes since your last backup." : backup.fromFile ? "There are changes since you loaded your backup." : "You have no backup yet."} This browser is the only place that has them.</p>
      <div className="lab-actions">
        {go("backup", "Back up")}
        <button type="button" onClick={() => library.actions.remindLater()}>
          Later
        </button>
      </div>
    </div>
  );
}
