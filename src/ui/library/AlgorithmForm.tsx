import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { Algorithm, LibraryController, PairRow } from "../../app/libraryTypes";
import { useForm } from "./leaving";
import { Screen } from "./parts";

interface AlgorithmFormProps {
  library: LibraryController;
  row: PairRow;
  /** The one to edit, or null for a new one. */
  seen: Algorithm | null;
  bar: ReactNode;
  onClose: () => void;
}

/** Says while typing whether it does the pair, so nothing wrong can be saved. */
export function AlgorithmForm({ library, row, seen: opened, bar, onClose }: AlgorithmFormProps) {
  const { actions } = library;
  const [seen, setSeen] = useState(opened);
  const [text, setText] = useState(opened?.text ?? "");
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => box.current?.focus(), []);

  const check = useMemo(() => (text.trim() ? actions.checkText(row.case, text) : null), [actions, row.case, text]);

  const { question, close } = useForm(text.trim() !== (seen?.text ?? "").trim(), () => {
    actions.dismissMessage();
    onClose();
  });

  async function save() {
    if (!check?.ok) return;
    const outcome = seen ? await actions.editAlgorithm(seen, text) : await actions.addAlgorithm(row.case, text);
    if (outcome === "saved") onClose();
    // What was typed stays. The next try is against the algorithm as it is now, or adds it if that is gone.
    if (outcome === "changed") {
      const list = Object.values(library.getState().pairs).flatMap(({ rows }) => rows.find((each) => each.case === row.case)?.algorithms ?? []);
      setSeen(list.find((each) => each.id === seen?.id) ?? null);
    }
  }

  return (
    <Screen
      panel={
        <form
          id={id}
          className="lab-panel"
          aria-label={seen ? `Edit an algorithm for ${row.letters}` : `Add an algorithm for ${row.letters}`}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h2>{seen ? `Edit ${row.letters}` : `Add to ${row.letters}`}</h2>
          <label className="lab-field">
            Algorithm
            <textarea
              ref={box}
              rows={3}
              value={text}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              onChange={({ target }) => setText(target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                void save();
              }}
            />
          </label>
          <p role="status" className="library-check" data-ok={check?.ok}>
            {!check && "Type it as in your sheet. It is checked as you type."}
            {check?.ok && `✓ This does ${row.letters}.`}
            {check?.ok && check.endsTurned && " ! But it leaves the whole cube turned, so turn the cube back before the next pair."}
            {check?.ok === false && `! ${check.message}`}
          </p>
          {seen && seen !== opened && (
            <p className="lab-warn">
              ! It is now <span className="library-alg">{seen.text ?? "without notation"}</span>, changed in another tab. Save puts yours in
              its place.
            </p>
          )}
          {opened && !seen && <p className="lab-warn">! It was deleted in another tab. Save adds yours as a new one.</p>}
          {seen?.source === "cube" && <p>The turns that the cube reported stay as they are. This only changes the notation shown.</p>}
          <p className="lab-small">
            You can use R U F L D B, wide moves such as r or Rw, slices M E S, rotations x y z, [A, B] for a commutator, [A: B] for a
            setup, and (R U)2 to repeat.
          </p>
        </form>
      }
      dock={
        <>
          {bar}
          {question ?? (
            <div className="lab-actions">
              <button key="cancel" type="button" onClick={close}>
                Cancel
              </button>
              <button key="save" type="submit" form={id} className="lab-primary" disabled={!check?.ok}>
                Save
              </button>
            </div>
          )}
        </>
      }
    />
  );
}
