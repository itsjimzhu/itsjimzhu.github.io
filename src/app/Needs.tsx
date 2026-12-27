/** Give a page the shared parts it needs, or say plainly why it cannot have them. */
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import type { CubeParts } from "./page";
import type { Shared } from "./shared";

interface NeedsProps<Parts> {
  shared: Shared;
  /** The page's heading while it is not there yet. */
  title: string;
  /** For the Home button. The home page itself has none. */
  leave?: () => void;
  children: (parts: Parts) => ReactNode;
}

export function NeedsCube({ shared, title, leave, children }: NeedsProps<CubeParts>) {
  const { cube, cubeFailed } = useSyncExternalStore(shared.subscribe, shared.getState);
  useEffect(() => shared.needCube(), [shared]);
  if (cube) return children(cube);
  const what = title === "Smart Cube Lab" ? "The Lab" : "This page";
  return (
    <main>
      <h1>{title}</h1>
      <p role="status">{cubeFailed ? `${what} could not be loaded. Check your connection, then reload the page.` : "Loading…"}</p>
      {leave && (
        <button type="button" onClick={leave}>
          Home
        </button>
      )}
    </main>
  );
}

export function NeedsDatabase({ shared, title, leave, children }: NeedsProps<IDBDatabase>) {
  const { db, storageProblem, storageSlow } = useSyncExternalStore(shared.subscribe, shared.getState);
  useEffect(() => shared.needDatabase(), [shared]);
  if (db) return children(db);
  // Trying again cannot help with these.
  const reload = storageProblem?.code === "closed" || storageProblem?.code === "newer-version";
  return (
    <main>
      <h1>{title}</h1>
      {/* Both stay in the page, because screen readers can miss one that comes with its text. */}
      <p role="status">{storageProblem ? "" : "Opening your saved data…"}</p>
      <div role="alert">
        {storageSlow && (
          <>
            <p>
              Your saved data is probably still open in another tab. Close the app's other tabs, also those in the background. This page then goes on by itself.
            </p>
            <p>If that does not help, close the browser completely and open it again. Do not clear the site's data: that deletes your history.</p>
          </>
        )}
        {storageProblem && (
          <>
            <p>! {storageProblem.message}</p>
            {storageProblem.code === "closed" && <p>Another tab updated the app, or this site's data was cleared.</p>}
            <p>{reload ? "Reloading disconnects the cube, so connect it again afterwards." : "The Smart Cube Lab works without saved data."}</p>
          </>
        )}
      </div>
      {storageProblem && (
        <p>
          <button type="button" onClick={reload ? () => location.reload() : shared.retryDatabase}>
            {reload ? "Reload the page" : "Try again"}
          </button>
        </p>
      )}
      {leave && (
        <button type="button" onClick={leave}>
          Home
        </button>
      )}
    </main>
  );
}
