import type { ReactNode } from "react";

/** Stands in for a page that is not built yet. Nothing links to it. */
export function ComingPage({ title, leave, children }: { title: string; leave: () => void; children?: ReactNode }) {
  return (
    <main>
      <h1>{title}</h1>
      {children}
      <p>This page is not ready yet.</p>
      <button type="button" onClick={leave}>
        Home
      </button>
    </main>
  );
}
