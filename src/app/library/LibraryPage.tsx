import { useEffect, useState } from "react";
import { loadCube } from "../../cube/state";
import { askToKeepData } from "../../storage/database";
import { LibraryScreens, type OnlyPair } from "../../ui/library/LibraryScreens";
import { detailOf } from "../adding/wanted";
import { detailHere } from "../pages";
import type { DatabaseParts, PageExit } from "../page";
import { saveFile } from "../saveFile";
import { Library } from "./controller";

/** Algorithms, sheet import, settings and backups. It needs no cube. With `only` it is the page of one pair, over another page. */
export function LibraryPage({ db, leave, leaveAnyway, goTo, beforeLeave, only }: DatabaseParts & PageExit & { only?: OnlyPair }) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [failed, setFailed] = useState(false);
  const [opensWith] = useState<"settings" | "algorithms">(() => (detailHere() === "settings" ? "settings" : "algorithms"));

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
          builtIn: true,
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

  if (library) {
    const addOnCube = (name: string | null) => goTo("add", name === null ? undefined : detailOf(name));
    const speedDrill = (name: string, compare?: readonly string[]) => goTo("practice", [detailOf(name), ...(compare ? ["compare", ...compare] : ["speed"])].join("/"));
    return <LibraryScreens library={library} leaveAnyway={leaveAnyway} beforeLeave={beforeLeave} addOnCube={addOnCube} speedDrill={speedDrill} opensWith={opensWith} only={only} />;
  }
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
