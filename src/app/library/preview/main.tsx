/**
 * The real page on this browser's real database, with made-up algorithms to fill it.
 * Built only by vite.library-preview.config.ts, for development and browser checks.
 */
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { loadCube } from "../../../cube/state";
import { exportTraining } from "../../../storage/transfer";
import { STORES, openDatabase, transact } from "../../../storage/database";
import { LibraryPage } from "../LibraryPage";
import { madeUpSheet } from "./madeUp";

const cube = await loadCube();
const tools = {
  sheet: (kind: "corner" | "edge") => madeUpSheet(cube, kind),
  export: async (db: IDBDatabase) => (await exportTraining(db, cube)).json,
  async clear(db: IDBDatabase) {
    await transact(db, "readwrite", STORES, (tx) => STORES.forEach((name) => tx.objectStore(name).clear()));
    localStorage.clear();
  },
};
declare global {
  interface Window {
    preview: typeof tools & { db?: IDBDatabase };
  }
}
window.preview = tools;

function Preview() {
  const [db, setDb] = useState<IDBDatabase | null>(null);
  const [open, setOpen] = useState(location.hash === "#algorithms");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    openDatabase().then(
      (opened) => {
        window.preview.db = opened;
        setDb(opened);
      },
      (error: Error) => setProblem(error.message),
    );
  }, []);
  const close = () => setOpen(false);
  // There is no back gesture here: see tests/library-leaving.test.tsx for that.
  if (db && open) return <LibraryPage db={db} leave={close} leaveAnyway={close} goTo={close} beforeLeave={() => () => {}} />;
  return (
    <main>
      <h1>Algorithms preview</h1>
      <p role="status">{problem || (db ? "Ready" : "Opening…")}</p>
      <button type="button" onClick={() => setOpen(true)}>
        Open the page
      </button>
      <button type="button" disabled={!db} onClick={() => void tools.clear(db!)}>
        Clear everything
      </button>
      {(["corner", "edge"] as const).map((kind) => (
        <a key={kind} className="big-link" download={`made-up-${kind}s.csv`} href={`data:text/csv,${encodeURIComponent(tools.sheet(kind))}`}>
          Made-up {kind} sheet
        </a>
      ))}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
