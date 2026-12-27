import { useState, type ReactNode } from "react";
import type { CellNote, LibraryController, PieceKind, SheetReportView } from "../../app/libraryTypes";
import { BuiltInPart, RemoveQuestion } from "./BuiltInPart";
import { useBack } from "./leaving";
import { FileButton, KIND_TEXT, Problems, Screen, many, useLibrary } from "./parts";
import type { Tab } from "./LibraryScreens";

/** Phones name the type of a CSV file in several ways, and one that is not listed cannot be chosen. */
const CSV_TYPES = ".csv,text/csv,text/comma-separated-values,application/csv,application/vnd.ms-excel,text/plain";

interface ImportScreenProps {
  library: LibraryController;
  bar: ReactNode;
  tabs: ReactNode;
  onSee: (kind: PieceKind) => void;
  onGo: (tab: Tab) => void;
}

export function ImportScreen({ library, bar, tabs, onSee, onGo }: ImportScreenProps) {
  const { sheet, busy, backup, builtIn } = useLibrary(library);
  const { actions } = library;
  const [removing, setRemoving] = useState(false);
  useBack(removing ? () => setRemoving(false) : null);
  // While it is being saved, back does nothing, because that cannot be stopped.
  useBack(sheet && (() => void (busy || actions.closeSheet())));
  const choose = (text: string, primary = false) => (
    <FileButton key="choose" text={text} label="Sheet file" accept={CSV_TYPES} primary={primary} onFile={(file) => void actions.openSheet(file)} />
  );

  if (!sheet) {
    return (
      <Screen
        panel={
          <section className="lab-panel" aria-label="Import a sheet">
            <h2>Import a sheet</h2>
            {busy && <p role="status">Checking the sheet…</p>}
            <p>Choose a CSV file with your corners, or one with your edges. You see what is in it before anything is saved.</p>
            <ul className="library-points">
              <li>The first letter of the pair is at the top of the column, and the second is at the start of the row.</li>
              <li>In a spreadsheet, use File, Download or Export, then CSV. That gives one sheet at a time.</li>
              <li>Algorithms that you already have are never changed.</li>
              {builtIn.saved > 0 && <li>Built-in ones stay the main ones beside yours. To use only your own, import your sheets, then remove the built-in ones. Those that are in your sheets too stay.</li>}
            </ul>
            <BuiltInPart builtIn={builtIn} busy={busy} actions={actions} onRemove={() => {
              actions.dismissMessage();
              setRemoving(true);
            }} />
          </section>
        }
        dock={removing ? (
          <RemoveQuestion
            saved={builtIn.saved}
            older={builtIn.older}
            own={backup.counts.algorithms - builtIn.saved}
            onNo={() => setRemoving(false)}
            onYes={() => {
              setRemoving(false);
              void actions.removeBuiltIn();
            }}
          />
        ) : (
          <>
            {bar}
            <div className="lab-actions">{choose("Choose a CSV file", true)}</div>
            {tabs}
          </>
        )}
      />
    );
  }

  if (!sheet.report || !sheet.kind) {
    return (
      <Screen
        panel={
          <section className="lab-panel" aria-label="Corners or edges">
            <h2>Corners or edges?</h2>
            {busy && <p role="status">Checking the sheet…</p>}
            <p>
              <strong className="library-file">{sheet.fileName}</strong> has only letters as headings, so the app cannot tell. Nothing is saved yet.
            </p>
          </section>
        }
        dock={
          <>
            {bar}
            <div className="lab-actions">
              <button type="button" className="lab-primary" onClick={() => void actions.setSheetKind("corner")}>
                Corners
              </button>
              <button type="button" className="lab-primary" onClick={() => void actions.setSheetKind("edge")}>
                Edges
              </button>
              <button type="button" onClick={() => actions.closeSheet()}>
                Cancel
              </button>
            </div>
            {tabs}
          </>
        }
      />
    );
  }

  const { kind, report, saved, marked, asked } = sheet;
  const count = report.additions + report.builtIn.length;
  const other: PieceKind = kind === "corner" ? "edge" : "corner";
  if (saved !== null) {
    const lost = count - saved;
    return (
      <Screen
        panel={
          <section className="lab-panel" aria-label="Sheet saved">
            <h2 role="status">✓ Saved {many(saved, `${kind} algorithm`)}</h2>
            {marked > 0 && <p>{marked === saved ? (saved === 1 ? "It was" : "They were") : `${marked} of them ${marked === 1 ? "was" : "were"}`} here as built in, and now {marked === 1 ? "counts" : "count"} as yours. {marked === 1 ? "It stays" : "They stay"} if you remove the built-in ones.</p>}
            {lost > 0 && <p>{many(lost, "algorithm")} had been saved in another tab meanwhile, so {lost === 1 ? "it was" : "they were"} left as {lost === 1 ? "it is" : "they are"}.</p>}
            {refusedCount(report) > 0 && <p>! {many(refusedCount(report), "cell")} that needed a look {refusedCount(report) === 1 ? "was" : "were"} not saved.</p>}
            {!backup.upToDate && <p>These are only in this browser. When you have imported everything, save a backup.</p>}
          </section>
        }
        dock={
          <>
            {bar}
            <div className="lab-actions">
              <button key="see" type="button" onClick={() => {
                actions.closeSheet();
                onSee(kind);
              }}>
                See them
              </button>
              <button key="backup" type="button" onClick={() => {
                actions.closeSheet();
                onGo("backup");
              }}>
                Back up
              </button>
              {choose(`Import ${KIND_TEXT[other].toLowerCase()}`, true)}
            </div>
            {tabs}
          </>
        }
      />
    );
  }

  return (
    <Screen
      panel={
        <section className="lab-panel" aria-label="What is in the sheet">
          <h2>{KIND_TEXT[kind]}: check before saving</h2>
          <p>
            <strong className="library-file">{sheet.fileName}</strong>. Nothing is saved yet.
          </p>
          {asked && (
            <button type="button" onClick={() => void actions.setSheetKind(other)}>
              Read it as {KIND_TEXT[other].toLowerCase()} instead
            </button>
          )}
          <Report key={`${sheet.fileName} ${kind}`} report={report} />
        </section>
      }
      dock={
        <>
          {bar}
          <div className="lab-actions">
            <button key="cancel" type="button" onClick={() => actions.closeSheet()}>
              {count ? "Cancel" : "Close"}
            </button>
            {count > 0 ? (
              <button key="save" type="button" className="lab-primary" onClick={() => void actions.saveSheet()}>
                Save {many(count, "algorithm")}
              </button>
            ) : (
              choose("Choose another file", true)
            )}
          </div>
          {tabs}
        </>
      }
    />
  );
}

const refusedCount = ({ inverse, otherPair, notACycle, unreadable, samePiece }: SheetReportView) =>
  inverse.length + otherPair.length + notACycle.length + unreadable.length + samePiece.length;

function Report({ report }: { report: SheetReportView }) {
  const refused = refusedCount(report);
  const counts: [string, number][] = [
    ["New, will be saved", report.additions],
    ["Need a look, not saved", refused],
    ...(report.builtIn.length ? ([["Built in too, will count as yours", report.builtIn.length]] as [string, number][]) : []),
    ["Already saved", report.alreadySaved.length],
    ...(report.repeated.length ? ([["Twice in this sheet, saved once", report.repeated.length]] as [string, number][]) : []),
    ["Pairs left blank", report.blank],
  ];
  return (
    <>
      <dl className="lab-facts" aria-label="Counts">
        {counts.map(([name, count]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{count}</dd>
          </div>
        ))}
      </dl>
      {report.looksSwapped && (
        <p className="lab-warn">
          ! Most cells do the inverse of their pair, so rows and columns are probably swapped. The column must be the first letter, and
          the row the second. Swap them in your spreadsheet (transpose), then choose the file again.
        </p>
      )}
      <Problems title="Some headings need a look. Correct them in the sheet, then choose it again." problems={report.headingProblems} />
      {!report.additions && !report.builtIn.length && !refused && <p>There is nothing new to save.</p>}
      <Cells title="Do the inverse, not saved" cells={report.inverse}>
        Correct the algorithm in your sheet, or move it to the cell with the letters the other way round.
      </Cells>
      <Cells title="Do another pair, not saved" cells={report.otherPair}>
        Correct the algorithm in your sheet, or move it to the right cell.
      </Cells>
      <Cells title="Do not do a pair, not saved" cells={report.notACycle}>
        Correct the algorithm in your sheet. One wrong or missing turn is enough.
      </Cells>
      <Cells title="Cannot be read, not saved" cells={report.unreadable}>
        Correct what is written in the cell.
      </Cells>
      <Cells title="Should be blank, not saved" cells={report.samePiece}>
        Check whether the algorithm belongs in another cell.
      </Cells>
      <Cells title="Leave the cube turned" cells={report.turned}>
        These do the right pair and can be saved. But turn the whole cube back before the next pair, or that one is judged wrong.
      </Cells>
      <Cells title="Pairs that already have another one" cells={report.beside}>
        These are saved next to it. The main algorithm stays the same until you change it.
      </Cells>
      <Cells title="Several new ones for a pair" cells={report.several} plain>
        All are saved. The first in the sheet becomes the main one, which practice shows. You can choose another later.
      </Cells>
      <Cells title="Twice in this sheet" cells={report.repeated} plain closed>
        Each is saved once.
      </Cells>
      <Cells title="Built in too" cells={report.builtIn} closed>
        The app has put in the same ones. When you save, they count as yours, so they stay if you remove the built-in ones. The main ones stay the main ones.
      </Cells>
      <Cells title="Already saved" cells={report.alreadySaved} closed>
        Nothing happens to these.
      </Cells>
    </>
  );
}

/** More than this fills the screen many times over, so it starts closed. */
const MOST_OPEN = 20;

function Cells({ title, cells, closed, plain, children }: { title: string; cells: readonly CellNote[]; closed?: boolean; /** The notes are no warnings. */ plain?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!closed && cells.length <= MOST_OPEN);
  if (!cells.length) return null;
  return (
    <details className="lab-details library-cells" open={open} onToggle={({ currentTarget }) => setOpen(currentTarget.open)}>
      <summary>
        {title}: {cells.length}
      </summary>
      {open && (
        <>
          <p>{children}</p>
          <ul className="library-cards">
            {cells.map(({ cell, letters, text, note }) => (
              <li key={cell} className="library-card">
                <p>
                  <strong>{letters ?? "Unknown pair"}</strong>, cell {cell}
                </p>
                <p className="library-alg">{text}</p>
                {note && <p>{plain ? note : `! ${note}`}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
