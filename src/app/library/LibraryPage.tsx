import { useEffect, useState } from "react";
import { loadCube } from "../../cube/state";
import { askToKeepData } from "../../storage/database";
import { LibraryScreens } from "../../ui/library/LibraryScreens";
import { Library } from "./controller";

export interface LibraryPageProps {
  /** Open. The page never closes it. */
  db: IDBDatabase;
  /** Goes to the app's home. */
  leave: () => void;
}

function saveFile(name: string, type: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The browser may still be reading it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Algorithms, sheet import, settings and backups. It needs no cube. */
export function LibraryPage({ db, leave }: LibraryPageProps) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let left = false;
    let stop = () => {};
    loadCube().then(
      (cube) => {
        if (left) return;
        const opened = new Library({
          db,
          cube,
          now: () => new Date(),
          storage: () => localStorage,
          saveFile,
          askToKeepData,
          reload: () => location.reload(),
          // Not an animation frame: a hidden page gets none.
          pause: () => new Promise((resolve) => setTimeout(resolve, 20)),
        });
        stop = follow(db, opened);
        void opened.actions.refresh();
        setLibrary(opened);
      },
      () => {
        if (!left) setFailed(true);
      },
    );
    return () => {
      left = true;
      stop();
    };
  }, [db]);

  if (library) return <LibraryScreens library={library} leave={leave} />;
  return (
    <main>
      <h1>Algorithms</h1>
      <p role="status">{failed ? "This page could not be loaded. Check your connection, then reload the page." : "Loading…"}</p>
      <button type="button" onClick={leave}>
        Home
      </button>
    </main>
  );
}

/** Another tab can change the data or close the database. */
function follow(db: IDBDatabase, library: Library): () => void {
  const closed = () => library.closed();
  const look = () => {
    if (!document.hidden) void library.actions.refresh();
  };
  // `openDatabase` closes it on "versionchange", which itself sends no "close".
  db.addEventListener("versionchange", closed);
  db.addEventListener("close", closed);
  document.addEventListener("visibilitychange", look);
  window.addEventListener("focus", look);
  return () => {
    db.removeEventListener("versionchange", closed);
    db.removeEventListener("close", closed);
    document.removeEventListener("visibilitychange", look);
    window.removeEventListener("focus", look);
  };
}
