/**
 * What the back gesture and Home do inside the algorithm screens. Back closes what is open,
 * the newest first, and leaves only from the bare list or tabs. Home leaves at once. Both
 * ask before typed text is lost, and so does the browser before a reload.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Question } from "./parts";

/** The ways out. src/app/page.ts describes them. */
export interface LibraryExit {
  leaveAnyway(): void;
  beforeLeave(check: () => boolean): () => void;
}

/** Called with what to do if the text may be lost. */
type Ask = (then: () => void) => void;

interface Leaving extends LibraryExit {
  /** The form with typed text that would be lost, if one is open. */
  form: { current: Ask | null };
  /** False once the database was closed: nothing can be saved then, so nothing holds the user back. */
  active: boolean;
}

const LeavingContext = createContext<Leaving | null>(null);

function useLeaving(): Leaving {
  const leaving = useContext(LeavingContext);
  if (!leaving) throw new Error("Put this inside LeavingProvider.");
  return leaving;
}

export function LeavingProvider({ leaveAnyway, beforeLeave, active, children }: LibraryExit & { active: boolean; children: ReactNode }) {
  const form = useRef<Ask | null>(null);
  const value = useMemo(() => ({ leaveAnyway, beforeLeave, active, form }), [leaveAnyway, beforeLeave, active]);
  return <LeavingContext value={value}>{children}</LeavingContext>;
}

/** For the Home button. */
export function useGoHome(): () => void {
  const { leaveAnyway, form, active } = useLeaving();
  return () => (active && form.current ? form.current(leaveAnyway) : leaveAnyway());
}

/**
 * Give what closes the thing that is open, or null if nothing is. The one opened last gets
 * the back gesture, so call this where it is opened, not in a parent that opens with it.
 */
export function useBack(close: (() => void) | null): void {
  const { beforeLeave, active } = useLeaving();
  const latest = useRef(close);
  useEffect(() => void (latest.current = close));
  const isOpen = active && close !== null;
  useEffect(() => {
    if (!isOpen) return;
    return beforeLeave(() => {
      latest.current?.();
      return false;
    });
  }, [isOpen, beforeLeave]);
}

/**
 * For a form. `close` closes it, after a question if `unsaved`, and is for Cancel. While
 * `question` is not null, show it in place of the form's buttons.
 */
export function useForm(unsaved: boolean, onClose: () => void): { question: ReactNode; close: () => void } {
  const { form, active } = useLeaving();
  /** What to do if he gives the text up. */
  const [then, setThen] = useState<(() => void) | null>(null);
  /** Where he was typing. */
  const typing = useRef<Element | null>(null);

  const ask: Ask = (next) => {
    typing.current = document.activeElement;
    setThen(() => next);
  };
  const close = () => (unsaved ? ask(onClose) : onClose());
  const keep = () => {
    setThen(null);
    if (typing.current instanceof HTMLElement) typing.current.focus();
  };
  useBack(then ? keep : close);

  const holds = unsaved && active;
  useEffect(() => {
    if (!holds) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    form.current = ask;
    // Only while needed: browsers cannot keep a page ready for the back button with this.
    window.addEventListener("beforeunload", warn);
    return () => {
      form.current = null;
      window.removeEventListener("beforeunload", warn);
    };
  }, [holds, form]);

  const question = then && (
    <Question
      id="library-unsaved"
      title="Lose what you typed?"
      answers={
        <>
          <button key="keep" type="button" className="lab-primary" autoFocus onClick={keep}>
            Keep typing
          </button>
          <button key="lose" type="button" className="lab-warning" onClick={then}>
            Yes, lose it
          </button>
        </>
      }
    >
      It is not saved.
    </Question>
  );
  return { question, close };
}
