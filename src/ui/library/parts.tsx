/** Small parts that every algorithm screen uses. The styles are the Lab's, with library.css added. */
import { useEffect, useRef, type ReactNode } from "react";
import { useSyncExternalStore } from "react";
import type { LibraryController, LibraryState, PieceKind } from "../../app/libraryTypes";

export function useLibrary(library: LibraryController): LibraryState {
  return useSyncExternalStore(library.subscribe, library.getState);
}

export const KIND_TEXT: Record<PieceKind, string> = { corner: "Corners", edge: "Edges" };

/** 1, "pair" becomes "1 pair", and 2 becomes "2 pairs". */
export const many = (count: number, thing: string) => `${count} ${thing}${count === 1 ? "" : "s"}`;

/** "a", "a and b" or "a, b and c". */
export const listed = (parts: readonly string[]) =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

/** The scrolling part and the controls below it. Every screen is one of these. */
export function Screen({ hidden, panel, dock }: { hidden?: boolean; panel: ReactNode; dock: ReactNode }) {
  return (
    <>
      <div className="lab-panels" hidden={hidden}>
        {panel}
      </div>
      <footer className="lab-dock" hidden={hidden}>
        {dock}
      </footer>
    </>
  );
}

/** Takes the focus when it appears, so that a screen reader and the keyboard follow to the new screen. */
export function Title({ children }: { children: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  return (
    <h2 ref={title} tabIndex={-1}>
      {children}
    </h2>
  );
}

/** Seen here, and read out by the live regions in LibraryScreens.tsx, which are always in the page. */
export function MessageBar({ library }: { library: LibraryController }) {
  const { message } = useLibrary(library);
  if (!message) return null;
  return (
    <div className="lab-message" data-kind={message.kind}>
      <span className="lab-icon" aria-hidden="true">
        {message.kind === "problem" ? "!" : "i"}
      </span>
      <div>
        <p>{message.text}</p>
      </div>
      <button type="button" aria-label="Close message" onClick={() => library.actions.dismissMessage()}>
        Close
      </button>
    </div>
  );
}

interface FileButtonProps {
  text: string;
  /** For screen readers and tests: what the hidden file field is for. */
  label: string;
  accept: string;
  primary?: boolean;
  onFile: (file: File) => void;
}

export function FileButton({ text, label, accept, primary, onFile }: FileButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={primary ? "lab-primary" : undefined} onClick={() => input.current?.click()}>
        {text}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        aria-label={label}
        onChange={({ target }) => {
          const file = target.files?.[0];
          if (file) onFile(file);
          // So that choosing the same file again counts as a change.
          target.value = "";
        }}
      />
    </>
  );
}

interface ChoicesProps<T extends string> {
  label: string;
  options: Record<T, string>;
  value: T;
  onChoose: (value: T) => void;
}

export function Choices<T extends string>({ label, options, value, onChoose }: ChoicesProps<T>) {
  return (
    <div className="lab-choices" role="group" aria-label={label}>
      {(Object.keys(options) as T[]).map((name) => (
        <button key={name} type="button" aria-pressed={name === value} onClick={() => onChoose(name)}>
          {options[name]}
        </button>
      ))}
    </div>
  );
}

/** A question in place of the other buttons. Put the safe answer where the button that asked was. */
export function Question({ id, title, children, answers }: { id: string; title: string; children?: ReactNode; answers: ReactNode }) {
  return (
    <div role="group" aria-labelledby={id}>
      <p id={id}>
        <strong>{title}</strong> {children}
      </p>
      <div className="lab-actions">{answers}</div>
    </div>
  );
}

/** The first few, because one bad file can have thousands. */
export function Problems({ title, problems }: { title: string; problems: readonly string[] }) {
  if (!problems.length) return null;
  const [first, rest] = [problems.slice(0, 5), problems.length - 5];
  return (
    <div className="lab-warn" role="group" aria-label={title}>
      <p>! {title}</p>
      <ul className="library-points">
        {first.map((problem, i) => (
          <li key={i}>{problem}</li>
        ))}
        {rest > 0 && <li>And {rest} more.</li>}
      </ul>
    </div>
  );
}
