import { useState, type ReactNode } from "react";
import type { LibraryController, LetteringScheme, PieceKind, SettingName, Settings } from "../../app/libraryTypes";
import { schemeName } from "../../algs/lettering";
import { FACES, type Face } from "../../cube/moves";
import { LettersChoice } from "../LettersChoice";
import { COLOURS, canBeInFront, holdText } from "./colours";
import { useForm } from "./leaving";
import { Choices, KIND_TEXT, Question, Screen, Title, many, useLibrary } from "./parts";

const HOLD_WHY = "Choose the colours on top and in front when you start an algorithm: if they are wrong, every pair is judged wrong.";

interface SettingsScreenProps {
  library: LibraryController;
  bar: ReactNode;
  tabs: ReactNode;
}

interface EditorProps {
  library: LibraryController;
  bar: ReactNode;
  onClose: () => void;
}

const EDITORS = { hold: HoldEditor, buffers: BufferEditor, letters: LetterEditor };

export function SettingsScreen({ library, bar, tabs }: SettingsScreenProps) {
  const { settings } = useLibrary(library);
  const [editing, setEditing] = useState<keyof typeof EDITORS | null>(null);
  /** What takes the place of the user's own letters, if he says yes. */
  const [replacing, setReplacing] = useState<LetteringScheme | null>(null);
  const { values, chosen, damaged } = settings;
  const { hold, edgeBuffer, cornerBuffer, lettering } = values;
  const scheme = schemeName(lettering);

  if (editing) {
    const Editor = EDITORS[editing];
    return <Editor library={library} bar={bar} onClose={() => setEditing(null)} />;
  }

  const state = (...names: SettingName[]) => {
    if (names.some((name) => damaged.includes(name))) return "! What you chose is damaged, so this is the usual one. Choose again.";
    return names.some((name) => chosen.includes(name)) ? "You chose this." : "Not chosen yet. This is the usual one.";
  };
  const saveLetters = (to: LetteringScheme) => {
    setReplacing(null);
    void library.actions.saveSettings({ lettering: to }, values);
  };
  const change = (what: keyof typeof EDITORS, name: string, text = "Change") => (
    <button type="button" aria-label={`${text}: ${name}`} onClick={() => {
      library.actions.dismissMessage();
      setEditing(what);
    }}>
      {text}
    </button>
  );
  return (
    <Screen
      panel={
        <section className="lab-panel" aria-label="Settings">
          <div className="library-card">
            <h2>Your solving orientation</h2>
            <p className="library-value">{capital(holdText(hold))}</p>
            <p>{state("hold")}</p>
            <p>{HOLD_WHY}</p>
            {change("hold", "solving orientation", chosen.includes("hold") ? "Change" : "Check or change")}
          </div>
          <div className="library-card">
            <h2>Buffers</h2>
            <p className="library-value">
              Edges {withLetter(lettering, "edge", edgeBuffer)}, corners {withLetter(lettering, "corner", cornerBuffer)}
            </p>
            <p>{state("edgeBuffer", "cornerBuffer")}</p>
            {change("buffers", "buffers")}
          </div>
          <div className="library-card">
            <h2>Letters</h2>
            <p>How pairs are shown everywhere. {state("lettering")}</p>
            <LettersChoice value={lettering} onChoose={(to) => (scheme ? saveLetters(to) : setReplacing(to))} />
            {replacing && (
              <Question
                id="letters-replace"
                title="Replace your own letters?"
                answers={
                  <>
                    <button key="yes" type="button" className="lab-warning" onClick={() => saveLetters(replacing)}>
                      Yes, replace
                    </button>
                    <button key="no" type="button" autoFocus onClick={() => setReplacing(null)}>
                      Keep mine
                    </button>
                  </>
                }
              >
                The app does not keep them. Your progress stays.
              </Question>
            )}
            {scheme !== "names" && change("letters", "letters", "Edit single letters")}
          </div>
        </section>
      }
      dock={
        <>
          {bar}
          {tabs}
        </>
      }
    />
  );
}

/** "UF (C)", or only "UF" with sticker names. */
const withLetter = (lettering: LetteringScheme, kind: PieceKind, name: string) => (schemeName(lettering) === "names" ? name : `${name} (${lettering[kind][name]})`);

const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/**
 * `seen` is what was on the screen when it opened. If another tab has changed that, the
 * editor starts again from what is saved now.
 */
function useSaving({ library, onClose }: EditorProps) {
  const [seen, setSeen] = useState<Settings>(() => library.getState().settings.values);
  const save = async (changes: Partial<Settings>, reset: (now: Settings) => void) => {
    const outcome = await library.actions.saveSettings(changes, seen);
    if (outcome === "saved") onClose();
    if (outcome !== "changed") return;
    const now = library.getState().settings.values;
    setSeen(now);
    reset(now);
  };
  return { seen, save };
}

interface EditorDockProps extends EditorProps {
  save: () => void;
  text?: string;
  disabled: boolean;
  /** Something was typed that is not saved, so ask before it is lost. A choice is quickly made again. */
  typed?: boolean;
}

function EditorDock({ library, bar, onClose, save, text = "Save", disabled, typed = false }: EditorDockProps) {
  const { question, close } = useForm(typed, () => {
    library.actions.dismissMessage();
    onClose();
  });
  return (
    <>
      {bar}
      {question ?? (
        <div className="lab-actions">
          <button key="cancel" type="button" onClick={close}>
            Cancel
          </button>
          <button key="save" type="button" className="lab-primary" disabled={disabled} onClick={save}>
            {text}
          </button>
        </div>
      )}
    </>
  );
}

function HoldEditor(props: EditorProps) {
  const { chosen } = useLibrary(props.library).settings;
  const { seen, save } = useSaving(props);
  const [top, setTop] = useState<Face>(seen.hold.top);
  const [front, setFront] = useState<Face | null>(seen.hold.front);
  const changed = top !== seen.hold.top || front !== seen.hold.front;
  const colours = (label: string, value: Face | null, choose: (face: Face) => void, allowed: (face: Face) => boolean) => (
    <div className="library-colours" role="group" aria-label={label}>
      <h3>{label}</h3>
      {FACES.map((face) => (
        <button key={face} type="button" aria-pressed={face === value} disabled={!allowed(face)} onClick={() => choose(face)}>
          <span className="library-swatch" data-colour={face} aria-hidden="true" />
          {COLOURS[face]}
        </button>
      ))}
    </div>
  );
  return (
    <Screen
      panel={
        <section className="lab-panel" aria-label="Your solving orientation">
          <Title>Your solving orientation</Title>
          <p>{HOLD_WHY}</p>
          <p>The Lab shows its cube in this orientation too.</p>
          {colours("On top", top, (face) => {
            setTop(face);
            if (front && !canBeInFront(face, front)) setFront(null);
          }, () => true)}
          {colours("In front", front, setFront, (face) => canBeInFront(top, face))}
          <p role="status">{front ? `Orientation: ${holdText({ top, front })}.` : "! Now choose the colour in front."}</p>
        </section>
      }
      dock={
        <EditorDock
          {...props}
          // Saying that the usual hold is right is a choice too.
          disabled={!front || (!changed && chosen.includes("hold"))}
          text={!changed && !chosen.includes("hold") ? "Yes, this is right" : "Save"}
          save={() => {
            if (front) void save({ hold: { top, front } }, ({ hold }) => {
              setTop(hold.top);
              setFront(hold.front);
            });
          }}
        />
      }
    />
  );
}

function BufferEditor(props: EditorProps) {
  const { pairs, settings } = useLibrary(props.library);
  const { seen, save } = useSaving(props);
  const [draft, setDraft] = useState({ edgeBuffer: seen.edgeBuffer, cornerBuffer: seen.cornerBuffer });
  const names = { edge: "edgeBuffer", corner: "cornerBuffer" } as const;
  // A damaged one can be chosen again as it is.
  const changed = Object.values(names).filter((name) => draft[name] !== seen[name] || settings.damaged.includes(name));
  const field = (kind: PieceKind) => {
    const name = names[kind];
    const count = pairs[kind].rows.reduce((sum, { algorithms }) => sum + algorithms.length, 0);
    return (
      <>
        <label className="lab-field">
          {kind === "edge" ? "Edge buffer" : "Corner buffer"}
          <select value={draft[name]} onChange={({ target }) => setDraft({ ...draft, [name]: target.value })}>
            {settings.stickers[kind].map((sticker) => (
              <option key={sticker} value={sticker}>
                {withLetter(seen.lettering, kind, sticker)}
              </option>
            ))}
          </select>
        </label>
        {draft[name] !== seen[name] && count > 0 && (
          <p className="lab-warn">
            ! What you have for {seen[name]} stays saved ({many(count, "algorithm")}), but only pairs from {draft[name]} are shown. Change
            back to see it again.
          </p>
        )}
      </>
    );
  };
  return (
    <Screen
      panel={
        <section className="lab-panel" aria-label="Buffers">
          <Title>Buffers</Title>
          <p>The sticker that every pair starts from.{schemeName(seen.lettering) !== "names" && " The letter is in brackets."}</p>
          {field("edge")}
          {field("corner")}
        </section>
      }
      dock={
        <EditorDock
          {...props}
          disabled={!changed.length}
          save={() => void save(Object.fromEntries(changed.map((name) => [name, draft[name]])), ({ edgeBuffer, cornerBuffer }) => setDraft({ edgeBuffer, cornerBuffer }))}
        />
      }
    />
  );
}

const FACE_NAMES: Record<string, string> = { U: "Top (U)", F: "Front (F)", R: "Right (R)", B: "Back (B)", L: "Left (L)", D: "Bottom (D)" };

/** The last character typed, so that a new letter replaces the old one. */
function oneLetter(typed: string): string {
  const letter = [...typed.trim()].at(-1) ?? "";
  const capital = letter.toUpperCase();
  return [...capital].length === 1 ? capital : letter;
}

function LetterEditor(props: EditorProps) {
  const { actions } = props.library;
  const { settings } = useLibrary(props.library);
  const { seen, save } = useSaving(props);
  const [kind, setKind] = useState<PieceKind>("corner");
  const [draft, setDraft] = useState<LetteringScheme>(seen.lettering);
  const problems = actions.checkLettering(draft);
  const names = [...settings.stickers.corner.map((name) => ["corner", name] as const), ...settings.stickers.edge.map((name) => ["edge", name] as const)];
  const differs = (other: LetteringScheme) => names.some(([each, name]) => draft[each][name] !== other[each][name]);
  const changed = differs(seen.lettering) || settings.damaged.includes("lettering");
  const faces = [...new Set(settings.stickers[kind].map((name) => name[0]))];
  return (
    <Screen
      panel={
        <section className="lab-panel" aria-label="Letters">
          <Title>Letters</Title>
          <p>Each sticker has one letter. Changing letters never changes your algorithms, only how pairs are called.</p>
          {faces.map((face) => (
            <fieldset key={face} className="library-letters">
              <legend>{FACE_NAMES[face]}</legend>
              {settings.stickers[kind].filter((name) => name[0] === face).map((name) => (
                <label key={name} className="lab-field">
                  {name}
                  <input
                    type="text"
                    value={draft[kind][name] ?? ""}
                    autoComplete="off"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    onFocus={({ target }) => target.select()}
                    onChange={({ target }) => setDraft({ ...draft, [kind]: { ...draft[kind], [name]: oneLetter(target.value) } })}
                  />
                </label>
              ))}
            </fieldset>
          ))}
        </section>
      }
      dock={
        <>
          <p role="status" className="library-check" data-ok={!problems.length}>
            {problems.length > 0 && `! ${problems[0]}${problems.length > 1 ? ` ${problems.length - 1} more to correct.` : ""}`}
          </p>
          <Choices label="Corners or edges" options={KIND_TEXT} value={kind} onChoose={setKind} />
          <EditorDock {...props} typed={differs(seen.lettering)} disabled={!changed || problems.length > 0} save={() => void save({ lettering: draft }, ({ lettering }) => setDraft(lettering))} />
        </>
      }
    />
  );
}
