/**
 * Which page is shown, and the way in and out. The address says which: nothing for the home
 * page, and #lab, #practice, #algorithms, #statistics or #add. A page can have a detail after a slash, such
 * as the pair to add in #add/UFR-UBL-FDR. The page reads it once, when it opens.
 *
 * #practice, #solve, #menu and #cube are the home page too, with a round, a solve, the menu or the connection
 * open. They have an address so that the back gesture closes that, and not the app.
 *
 * The home page is always the history entry before a page, so that Android's back gesture
 * leads there and can be stopped. Every entry is numbered in `history.state`, so that a
 * stopped move can be undone exactly. An entry without a number was made by the browser: a
 * bookmark, or an address typed while the app was open.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { PageExit } from "./page";

const PAGES = ["lab", "practice", "solve", "algorithms", "statistics", "add", "menu", "cube"] as const;
export type PageName = "home" | (typeof PAGES)[number];

export interface Pages extends PageExit {
  page: PageName;
  /** Goes to a page, unless a `beforeLeave` check says no. */
  open(page: PageName, detail?: string): void;
  /** When the home page was last arrived at, on the clock of `performance.now()`. */
  arrivedHomeAt(): number;
}

/** The home page, whatever is open on it. */
export const isTimer = (page: PageName): boolean => page === "home" || page === "practice" || page === "solve" || page === "menu" || page === "cube";

const pageHere = (): PageName => PAGES.find((name) => location.hash.split("/")[0] === `#${name}`) ?? "home";
/** What the address has after the page's name, or null. Anyone can type it, so check it. */
export const detailHere = (): string | null => location.hash.split("/")[1] ?? null;
const numberHere = (): number | null => (history.state as { at?: number } | null)?.at ?? null;

/** Numbers an entry that the browser made, and puts the home page before it if needed. */
function adopt(at: number, afterHome: boolean): number {
  if (afterHome || pageHere() === "home") {
    history.replaceState({ at }, "");
    return at;
  }
  const { hash, pathname, search } = location;
  history.replaceState({ at }, "", pathname + search);
  history.pushState({ at: at + 1 }, "", hash);
  return at + 1;
}

/** `closeFirst` is a check for every page, called before the page's own. It must not change. */
export function usePages(closeFirst: () => boolean): Pages {
  const [page, setPage] = useState(pageHere);
  const here = useRef({ page, at: 0, href: "" });
  const checks = useRef(new Set<{ check: (to: PageName) => boolean }>());
  /** On the way home with nothing left to ask. A second tap must not go back past it. */
  const leaving = useRef(false);
  const arrivedHome = useRef(-Infinity);

  const actions = useMemo(() => {
    const mayLeave = (to: PageName) => closeFirst() && [...checks.current].reverse().every(({ check }) => check(to));
    const addressOf = (name: PageName, detail?: string) => (detail === undefined ? `#${name}` : `#${name}/${detail}`);
    const show = (at: number) => {
      here.current = { page: pageHere(), at, href: location.href };
      setPage(here.current.page);
    };
    const goHome = () => {
      if (leaving.current || here.current.page === "home") return;
      leaving.current = true;
      history.back();
    };
    return {
      start: () => show(numberHere() ?? adopt(0, false)),
      /** After the browser moved to another entry. It is too late to stop that, only to undo it. */
      onPopState() {
        const from = here.current;
        const to = pageHere();
        const number = numberHere();
        // The same address again, which replaces the entry.
        if (number === null && location.href === from.href) return history.replaceState({ at: from.at }, "");
        const at = number ?? from.at + 1;
        if (to === from.page && to !== "home") {
          here.current = { ...from, at };
          return;
        }
        if (from.page !== "home" && !leaving.current && !mayLeave(to)) {
          // The page is still open meanwhile. `go(0)` would reload it.
          if (at !== from.at) history.go(from.at - at);
          return;
        }
        leaving.current = false;
        if (to === "home") arrivedHome.current = performance.now();
        show(number ?? adopt(at, from.page === "home"));
      },
      open(name: PageName, detail?: string) {
        if (leaving.current || !mayLeave(name)) return;
        // Only home stays the entry before it.
        const isHome = here.current.page === "home";
        const at = here.current.at + (isHome ? 1 : 0);
        history[isHome ? "pushState" : "replaceState"]({ at }, "", addressOf(name, detail));
        show(at);
      },
      arrivedHomeAt: () => arrivedHome.current,
      leave() {
        if (!leaving.current && mayLeave("home")) goHome();
      },
      leaveAnyway: goHome,
      goTo(name: PageName, detail?: string) {
        if (leaving.current || here.current.page === "home") return;
        // The home page stays the entry before it.
        const { at } = here.current;
        history.replaceState({ at }, "", addressOf(name, detail));
        show(at);
      },
      beforeLeave(check: (to: PageName) => boolean) {
        const entry = { check };
        checks.current.add(entry);
        return () => void checks.current.delete(entry);
      },
    };
  }, [closeFirst]);

  useEffect(() => {
    actions.start();
    window.addEventListener("popstate", actions.onPopState);
    return () => window.removeEventListener("popstate", actions.onPopState);
  }, [actions]);

  return useMemo(() => ({ ...actions, page }), [actions, page]);
}
