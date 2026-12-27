import { useEffect, useState, type ReactNode } from "react";
import type { Algorithm, LibraryController, NextReview, PairRow } from "../../app/libraryTypes";
import { AlgorithmForm } from "./AlgorithmForm";
import { useBack } from "./leaving";
import { Question, Screen, Title } from "./parts";

const SOURCE = { sheet: "From your sheet", typed: "Typed", cube: "Done on the cube", "built-in": "Built in" } as const;

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });
const reviewWords = (review: NextReview) => (review.kind === "later" ? `Next review: ${DAY.format(review.on)}` : review.kind === "due" ? "Due" : "New");

interface PairScreenProps {
  library: LibraryController;
  row: PairRow;
  buffer: string;
  bar: ReactNode;
  onBack: () => void;
  addOnCube: (name: string) => void;
  speedDrill: (name: string, compare?: readonly string[]) => void;
}

export function PairScreen({ library, row, buffer, bar, onBack, addOnCube, speedDrill }: PairScreenProps) {
  const { actions } = library;
  /** What the form is for: a new one, or the one being edited. */
  const [form, setForm] = useState<{ seen: Algorithm | null } | null>(null);
  const [deleting, setDeleting] = useState<Algorithm | null>(null);
  /** The ids of those to compare, while he picks two of several. */
  const [picked, setPicked] = useState<readonly string[] | null>(null);
  const { letters, algorithms, main } = row;
  const builtIn = actions.builtInFor(row.case);
  const canPutBack = builtIn !== null && !algorithms.some(({ text }) => text === builtIn);
  /** Put in by an earlier version of the app, which had another one for this pair. */
  const isOlder = ({ source, text }: Algorithm) => source === "built-in" && builtIn !== null && text !== builtIn;
  const hasOlder = algorithms.some(isOlder);
  const [review, setReview] = useState<NextReview | null>(null);
  useEffect(() => {
    let left = false;
    void actions.nextReview(row).then((found) => left || setReview(found));
    return () => void (left = true);
  }, [actions, row]);
  useBack(deleting && (() => setDeleting(null)));
  useBack(picked && (() => setPicked(null)));

  if (form) return <AlgorithmForm library={library} row={row} seen={form.seen} bar={bar} onClose={() => setForm(null)} />;

  if (picked) {
    return (
      <Screen
        panel={
          <section className="lab-panel" aria-label={`Compare algorithms for ${letters}`}>
            <Title>Pick two for {letters}</Title>
            {algorithms.map(({ id, text, faceTurns, isMain }) => (
              <button key={id} type="button" className="library-pick" aria-pressed={picked.includes(id)}
                onClick={() => setPicked(picked.includes(id) ? picked.filter((each) => each !== id) : [...picked, id].slice(-2))}>
                <span className="library-alg">{text ?? faceTurns?.join(" ")}</span>
                {isMain && " ★ Main"}
              </button>
            ))}
          </section>
        }
        dock={
          <div className="lab-actions">
            <button type="button" onClick={() => setPicked(null)}>
              Back
            </button>
            <button type="button" className="lab-primary" disabled={picked.length < 2} onClick={() => speedDrill(row.case, picked)}>
              Compare these two
            </button>
          </div>
        }
      />
    );
  }

  const cards = algorithms.map((algorithm) => (
    <li key={algorithm.id} className="library-card" data-main={algorithm.isMain}>
      <p className="library-alg">{algorithm.text ?? algorithm.faceTurns?.join(" ")}</p>
      <p>
        {algorithm.isMain && <strong>★ Main. </strong>}
        {SOURCE[algorithm.source]}{isOlder(algorithm) && ", from an earlier version of the app"}.{algorithm.text === null && " These are the turns as the cube reported them, by colour."}
      </p>
      {actions.endsTurned(algorithm) && (
        <p className="lab-warn">! This leaves the whole cube turned. Turn the cube back before the next pair.</p>
      )}
      <div className="lab-actions">
        {!algorithm.isMain && (
          <button type="button" aria-label={`Make main: ${algorithm.text ?? "turns from the cube"}`} onClick={() => actions.makeMain(algorithm)}>
            Make main
          </button>
        )}
        <button type="button" aria-label={`Edit: ${algorithm.text ?? "turns from the cube"}`} onClick={() => {
          actions.dismissMessage();
          setForm({ seen: algorithm });
        }}>
          Edit
        </button>
        <button type="button" aria-label={`Delete: ${algorithm.text ?? "turns from the cube"}`} onClick={() => {
          actions.dismissMessage();
          setDeleting(algorithm);
        }}>
          Delete
        </button>
      </div>
    </li>
  ));

  return (
    <Screen
      panel={
        <section className="lab-panel" aria-label={`Pair ${letters}`}>
          <Title>Pair {letters}</Title>
          <p>
            {buffer} → {row.first} → {row.second}
          </p>
          {algorithms.length > 0 && review && <p>{reviewWords(review)}</p>}
          {!algorithms.length && <p>This pair has no algorithm yet. Do it on the cube, or tap Add algorithm to type one.</p>}
          {algorithms.length > 0 && !main && <p className="lab-warn">! No main algorithm is chosen for this pair. Tap Make main on one.</p>}
          <ul className="library-cards">{cards}</ul>
          {algorithms.length > 0 && (
            <div className="lab-actions">
              <button type="button" onClick={() => speedDrill(row.case)}>
                Speed drill
              </button>
              {algorithms.length > 1 && (
                <button type="button" onClick={() => (algorithms.length === 2 ? speedDrill(row.case, algorithms.map(({ id }) => id)) : setPicked([]))}>
                  Compare
                </button>
              )}
            </div>
          )}
          <button type="button" onClick={() => addOnCube(row.case)}>
            Do {letters} on the cube
          </button>
          {canPutBack && (
            <>
              <p>
                {hasOlder ? "The app now has another built-in one:" : "The built-in one is"} <span className="library-alg">{builtIn}</span>
              </p>
              <button type="button" onClick={() => void actions.putBackBuiltIn(row.case)}>
                {hasOlder ? "Use the newer built-in one" : "Put the built-in one back"}
              </button>
              {algorithms.length > 0 && <p className="lab-small">It becomes the main one. {algorithms.length === 1 ? "The other one stays." : "The others stay."}</p>}
            </>
          )}
        </section>
      }
      dock={
        deleting ? (
          <Question
            id="library-delete"
            title={`Delete this algorithm for ${letters}?`}
            answers={
              <>
                <button key="yes" type="button" className="lab-warning" onClick={() => {
                  setDeleting(null);
                  void actions.deleteAlgorithm(deleting);
                }}>
                  Yes, delete
                </button>
                <button key="no" type="button" autoFocus onClick={() => setDeleting(null)}>
                  Keep it
                </button>
              </>
            }
          >
            <span className="library-alg">{deleting.text ?? "The turns from the cube"}</span> {builtIn !== null && deleting.text === builtIn ? "You can put it back here." : "This cannot be undone."}
          </Question>
        ) : (
          <>
            {bar}
            <div className="lab-actions">
              <button key="back" type="button" onClick={onBack}>
                Back to the list
              </button>
              <button key="add" type="button" className="lab-primary" onClick={() => {
                actions.dismissMessage();
                setForm({ seen: null });
              }}>
                Add algorithm
              </button>
            </div>
          </>
        )
      }
    />
  );
}
