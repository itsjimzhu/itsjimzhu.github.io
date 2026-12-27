import type { BuiltInView, LibraryActions } from "../../app/libraryTypes";
import { Question, many } from "./parts";

/** The algorithms that come with the app: what is in the list, and what can be added or removed. */
export function BuiltInPart({ builtIn, busy, actions, onRemove }: { builtIn: BuiltInView; busy: boolean; actions: LibraryActions; onRemove: () => void }) {
  const { saved, older, fill, beside, problem } = builtIn;
  return (
    <>
      <h2>Built-in algorithms</h2>
      <p>The app comes with one for every pair of the buffers UFR and UF. {saved ? `${saved} in your list ${saved === 1 ? "is" : "are"} marked as built in.` : "None in your list is marked as built in."}</p>
      {older > 0 && (
        <p>
          {older === saved ? (older === 1 ? "It is" : "They are") : `${older} of those ${older === 1 ? "is" : "are"}`} from an earlier version of the app, which now has {older === 1 ? "another one" : "others"} for {older === 1 ? "that pair" : "those pairs"}. Nothing changes unless you want it.
        </p>
      )}
      <OtherBuffers builtIn={builtIn} />
      {problem && <p className="lab-warn">! {problem}</p>}
      {fill > 0 && (
        <button type="button" disabled={busy} onClick={() => void actions.addBuiltIn("fill")}>
          Put in {fill} for pairs without one
        </button>
      )}
      {beside > 0 && (
        <button type="button" disabled={busy} onClick={() => void actions.addBuiltIn("beside")}>
          Add {beside} beside {older ? "those you have" : "yours"}
        </button>
      )}
      {beside > 0 && <p className="lab-small">{older ? "The" : "Your"} main algorithms stay the main ones.</p>}
      {saved > 0 && (
        <button type="button" disabled={busy} onClick={onRemove}>
          Remove the built-in ones…
        </button>
      )}
    </>
  );
}

export function OtherBuffers({ builtIn }: { builtIn: BuiltInView }) {
  return builtIn.otherBuffers.map(({ kind, buffer, for: theirs }) => (
    <p key={kind}>
      The built-in {kind} algorithms are for the buffer {theirs}. Yours is {buffer}, so they are not added.
    </p>
  ));
}

export function RemoveQuestion({ saved, older, own, onYes, onNo }: { saved: number; older: number; own: number; onYes: () => void; onNo: () => void }) {
  return (
    <Question
      id="library-remove-built-in"
      title={`Remove ${many(saved, "built-in algorithm")}?`}
      answers={
        <>
          <button key="yes" type="button" className="lab-warning" onClick={onYes}>
            Yes, remove
          </button>
          <button key="no" type="button" autoFocus onClick={onNo}>
            Keep them
          </button>
        </>
      }
    >
      {own ? `Your own ${many(own, "algorithm")} and your attempts stay.` : "Your list is then empty. Your attempts stay."} Those that you edited, or that were in a sheet you imported, count as your own. You can put {older ? "in the newer built-in ones" : "the built-in ones back"} here.
    </Question>
  );
}
