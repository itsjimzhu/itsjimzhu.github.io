import { useCallback, useRef, type MouseEvent } from "react";

/** A second tap this soon after the first was probably not meant as a new choice. */
export const DOUBLE_TAP_MS = 500;
/** How far a thumb may slip between the two taps, in CSS pixels. */
const SLIP = 24;

interface Tap {
  at: number;
  place: DOMRect;
  /** What every button was called, and where it was, when the tap landed. */
  buttons: { name: string; place: DOMRect }[];
}

const nameOf = (button: Element) => button.getAttribute("aria-label") ?? button.textContent ?? "";

function covers({ left, right, top, bottom }: DOMRect, x: number, y: number, extra = 0): boolean {
  return right > left && x >= left - extra && x <= right + extra && y >= top - extra && y <= bottom + extra;
}

/**
 * Put the result on `onClickCapture` around all the buttons. It drops a quick second
 * tap in the same place if a different button has appeared there. Buttons that were
 * already there, and new ones elsewhere, work at once.
 */
export function useDoubleTapGuard() {
  const last = useRef<Tap | null>(null);
  return useCallback((event: MouseEvent<HTMLElement>) => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    // `detail` is 0 for a key press, which has no place.
    if (!button || event.detail === 0) return;
    const { clientX: x, clientY: y, timeStamp: at } = event;
    const name = nameOf(button);
    const first = last.current;
    if (first && at - first.at < DOUBLE_TAP_MS && covers(first.place, x, y, SLIP)) {
      const wasHere = first.buttons.some((old) => old.name === name && covers(old.place, x, y));
      if (!wasHere) {
        event.preventDefault();
        event.stopPropagation();
        first.at = at;
        return;
      }
    }
    const all = [...event.currentTarget.querySelectorAll("button")];
    last.current = {
      at,
      place: button.getBoundingClientRect(),
      buttons: all.map((other) => ({ name: nameOf(other), place: other.getBoundingClientRect() })),
    };
  }, []);
}
