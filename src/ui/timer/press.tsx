import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from "react";
import { DOUBLE_TAP_MS } from "../lab/taps";

const TYPING = "input, textarea, select, [contenteditable]";
/** What a tap in the middle can be meant for instead. */
const OTHER = "a, button:not(.timer-press), input, textarea, select, summary, label, .timer-new";

/** In CSS pixels. Farther is a drag, such as turning the cube, and not a tap. */
const DRAG = 10;

/** Whether the tap is on the middle, and not on something else in it. */
function onMiddle(target: EventTarget): boolean {
  return target instanceof Element && target.closest("[data-press]") !== null && target.closest(OTHER) === null;
}

/**
 * Space, or a tap on whatever has `data-press`, calls `act`, on release. With null they do what
 * they always do. A drag is not a tap. Put `handlers` around it, on the element of `around`. `pressed` is true until
 * the release. Space also works while another button has the focus, but not in a text field, and
 * not behind an open menu or question.
 */
export function usePress(around: RefObject<HTMLElement | null>, act: (() => void) | null) {
  const [pressed, setPressed] = useState(false);
  const latest = useRef(act);
  latest.current = act;
  const last = useRef(-Infinity);

  /** Two at once are one, or a double tap would start a round and pause it. */
  const run = useRef(() => {
    const now = performance.now();
    if (now - last.current < DOUBLE_TAP_MS) return;
    last.current = now;
    latest.current?.();
  }).current;

  useEffect(() => {
    let down = false;
    const onDown = (event: KeyboardEvent) => {
      if (event.key !== " " || !latest.current || around.current?.closest("[inert]")) return;
      if (event.target instanceof Element && event.target.closest(TYPING)) return;
      event.preventDefault();
      down = true;
      setPressed(true);
    };
    const onUp = (event: KeyboardEvent) => {
      if (event.key !== " " || !down) return;
      // Or a button that has the focus is pressed too.
      event.preventDefault();
      down = false;
      setPressed(false);
      run();
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, [around, run]);

  const start = useRef({ x: 0, y: 0 });
  const isDrag = useRef(false);
  const release = () => setPressed(false);
  const handlers = {
    onPointerDown: (event: PointerEvent) => {
      start.current = { x: event.clientX, y: event.clientY };
      isDrag.current = false;
      setPressed(act !== null && onMiddle(event.target));
    },
    onPointerMove: (event: PointerEvent) => {
      if (isDrag.current || event.buttons === 0 || Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) < DRAG) return;
      isDrag.current = true;
      setPressed(false);
    },
    onPointerUp: release,
    onPointerCancel: release,
    onPointerLeave: release,
    onClick: (event: MouseEvent) => {
      // `detail` is 0 for a key press.
      if (onMiddle(event.target) && !(isDrag.current && event.detail > 0)) run();
    },
  };
  return { pressed: pressed && act !== null, handlers };
}

/** Says what a tap does. It is a button for who cannot tap the middle, whose click it leaves to the middle. */
export function PressHint({ pressed, text }: { pressed: boolean; text: string }) {
  return (
    <button type="button" className="timer-press">
      {pressed ? "Let go" : text}
    </button>
  );
}
