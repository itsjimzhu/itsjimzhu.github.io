import { useState, type ReactNode } from "react";
import type { Counts, LibraryController, LoadView, SettingName } from "../../app/libraryTypes";
import { useBack } from "./leaving";
import { FileButton, Problems, Question, Screen, listed, many, useLibrary } from "./parts";

const SETTING_TEXT: Record<SettingName, string> = { edgeBuffer: "edge buffer", cornerBuffer: "corner buffer", lettering: "letters", hold: "solving orientation" };
const settingsText = (names: readonly SettingName[]) => listed(names.map((name) => SETTING_TEXT[name]));

const countsText = ({ algorithms, sessions, attempts, solves }: Counts) =>
  listed([many(algorithms, "algorithm"), many(sessions, "session"), many(attempts, "attempt"), ...(solves ? [many(solves, "solve")] : [])]);
/** Leaves out the zeros. */
const someText = ({ algorithms, sessions, attempts, solves }: Counts) =>
  listed([algorithms && many(algorithms, "algorithm"), sessions && many(sessions, "session"), attempts && many(attempts, "attempt"), solves && many(solves, "solve")].filter((text) => typeof text === "string"));

const dateText = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

interface BackupScreenProps {
  library: LibraryController;
  bar: ReactNode;
  tabs: ReactNode;
}

export function BackupScreen({ library, bar, tabs }: BackupScreenProps) {
  const { backup, busy } = useLibrary(library);
  const { actions } = library;
  const [replacing, setReplacing] = useState(false);
  const { counts, saved, load } = backup;
  let close: (() => void) | null = null;
  if (load && replacing) close = () => setReplacing(false);
  // While it is being loaded, back does nothing, because that cannot be stopped.
  else if (load) close = () => void (busy || actions.closeBackup());
  else if (saved && !saved.seen) close = () => actions.closeFile();
  useBack(close);
  const choose = (text: string) => (
    <FileButton key="load" text={text} label="Backup file" accept=".json,application/json" onFile={(file) => {
      setReplacing(false);
      void actions.openBackup(file);
    }} />
  );

  if (load) {
    const nothingHere = (!load.here.algorithms || load.hereOnlyBuiltIn) && !load.here.sessions && !load.here.attempts && !load.here.solves && !load.hereSettings.length;
    let buttons = (
      <div className="lab-actions">
        <button key="back" type="button" onClick={() => actions.closeBackup()}>
          Cancel
        </button>
        {!nothingHere && (
          <button key="replace" type="button" onClick={() => setReplacing(true)}>
            Replace…
          </button>
        )}
        <button key="merge" type="button" className="lab-primary" onClick={() => void actions.loadBackup("merge")}>
          {nothingHere ? "Load it" : "Merge"}
        </button>
      </div>
    );
    if (load.loaded) {
      buttons = (
        <div className="lab-actions">
          <button key="done" type="button" className="lab-primary" onClick={() => actions.closeBackup()}>
            Done
          </button>
        </div>
      );
    } else if (replacing) {
      buttons = (
        <Question
          id="library-replace"
          title="Delete everything here first?"
          answers={
            <>
              <button key="no" type="button" autoFocus onClick={() => setReplacing(false)}>
                Keep it
              </button>
              <button key="yes" type="button" className="lab-warning" onClick={() => {
                setReplacing(false);
                void actions.loadBackup("replace");
              }}>
                Yes, replace
              </button>
            </>
          }
        >
          This deletes {countsText(load.here)}
          {load.hereSettings.length ? `, and your ${settingsText(load.hereSettings)}` : ""}. It cannot be undone{backup.upToDate ? "" : ", and not all of it is in your last backup"}.
        </Question>
      );
    }
    return (
      <Screen
        panel={<LoadPanel load={load} busy={busy} nothingHere={nothingHere} />}
        dock={
          <>
            {!replacing && bar}
            {buttons}
          </>
        }
      />
    );
  }

  const what = saved?.what === "attempts" ? "attempts" : "backup";
  return (
    <Screen
      panel={
        <section className="lab-panel" aria-label="Backup">
          {busy && <p role="status">Working on it. This can take a moment.</p>}
          {saved && (
            <div className="library-notice" role="status">
              <p>
                {saved.seen ? "✓ You said that this file is there: " : "Sent to your downloads: "}
                <strong className="library-file">{saved.name}</strong>
              </p>
              {saved.seen && what === "backup" && <p>Copy it to another device or online storage too, in case you lose this one.</p>}
            </div>
          )}
          {saved && <Problems title="Damaged data was left out of this file. The rest is in it." problems={saved.problems} />}
          <h2>Backup</h2>
          <p>Everything is saved only in this browser. A backup is one file with your algorithms, settings, attempts and solves.</p>
          <dl className="lab-facts" aria-label="Saved data">
            <div>
              <dt>In this browser</dt>
              <dd>{countsText(counts)}</dd>
            </div>
            <div>
              <dt>Last backup</dt>
              <dd>{backup.lastAt ? dateText(backup.lastAt) : backup.fromFile ? "The file you loaded" : "None that you confirmed"}</dd>
            </div>
            <div>
              <dt>Since then</dt>
              <dd>{backup.upToDate ? (backup.lastAt ? "✓ Nothing changed" : "✓ Same as the file you loaded") : "! Not all backed up"}</dd>
            </div>
          </dl>
          {backup.keeps === true && <p>✓ The browser has agreed not to clear this data by itself.</p>}
          {backup.keeps === false && <p>! The browser may clear this data if the device runs out of space, so keep a backup.</p>}
          <h2>Attempts as a table</h2>
          <p>{counts.attempts ? "A CSV file for a spreadsheet or Python. It cannot be loaded again." : "You have no attempts yet. After practice you can save them as a CSV file."}</p>
          {counts.attempts > 0 && (
            <button type="button" onClick={() => void actions.saveAttempts()}>
              Save attempts as CSV
            </button>
          )}
        </section>
      }
      dock={
        <>
          {bar}
          {saved && !saved.seen ? (
            <Question
              id="library-file-question"
              title="Is the file in your downloads?"
              answers={
                <>
                  <button key="again" type="button" onClick={() => void (what === "backup" ? actions.saveBackup() : actions.saveAttempts())}>
                    No, save again
                  </button>
                  <button key="there" type="button" className="lab-primary" onClick={() => actions.confirmFile()}>
                    Yes, it is there
                  </button>
                </>
              }
            >
              The app cannot see it.
            </Question>
          ) : (
            <div className="lab-actions">
              {choose("Load a backup")}
              <button key="save" type="button" className="lab-primary" onClick={() => void actions.saveBackup()}>
                Save a backup
              </button>
            </div>
          )}
          {tabs}
        </>
      }
    />
  );
}

function LoadPanel({ load, busy, nothingHere }: { load: LoadView; busy: boolean; nothingHere: boolean }) {
  const { has, here, settings, hereSettings, loaded } = load;
  const merge = <Points lines={mergeLines(load)} />;
  const lost = hereSettings.filter((name) => !settings.includes(name));
  return (
    <section className="lab-panel" aria-label="Load a backup">
      <h2 role={loaded ? "status" : undefined}>{loaded ? "✓ Backup loaded" : "Load this backup?"}</h2>
      {busy && <p role="status">Working on it. This can take a moment.</p>}
      <p>
        <strong className="library-file">{load.fileName}</strong> has {countsText(has)}
        {settings.length ? `, and your ${settingsText(settings)}` : ", and no settings"}.{!loaded && " Nothing is changed yet."}
      </p>
      {loaded === "replace" && <p>Everything that was here is gone, and this browser now has exactly what is in the file.</p>}
      {(loaded === "merge" || (!loaded && nothingHere)) && merge}
      {!loaded && !nothingHere && (
        <>
          <p>In this browser: {countsText(here)}.</p>
          <div className="library-card">
            <h3>Merge</h3>
            {merge}
          </div>
          <div className="library-card">
            <h3>Replace</h3>
            <Points
              lines={[
                `Deletes everything here: ${countsText(here)}${hereSettings.length ? `, and your ${settingsText(hereSettings)}` : ""}.`,
                "Then puts in everything from the file.",
                ...(lost.length ? [`The file has no choice for your ${settingsText(lost)}, so the usual one is used again.`] : []),
              ]}
            />
          </div>
        </>
      )}
    </section>
  );
}

function Points({ lines }: { lines: string[] }) {
  return (
    <ul className="library-points">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** What a merge will do, or did. */
function mergeLines({ merge, settings, hereSettings, loaded }: LoadView): string[] {
  const { added, unchanged, kept, mainsKept, settingsKept, sessionsEnded, attemptsRelinked, builtInReplaced, builtInGone, builtInNew } = merge;
  const say = (before: string, after: string) => (loaded ? after : before);
  const lines: string[] = [];
  const addedText = someText(added);
  const taken = settings.filter((name) => !hereSettings.includes(name));
  lines.push(addedText ? `${say("Adds", "Added")} ${addedText}.` : say("Adds no algorithms, sessions, attempts or solves.", "Added no algorithms, sessions, attempts or solves."));
  if (builtInReplaced) lines.push(`${say("Takes out", "Took out")} the ${many(builtInReplaced, "built-in algorithm")} here first, so that your list is as in the file.`);
  // Without these, putting in 818 for 817 hides that one comes back.
  if (builtInReplaced && builtInNew) {
    const deleted = builtInNew === 1 ? say("If you deleted it here, it comes back.", "If you had deleted it here, it is back.") : say("Any of them that you deleted here come back.", "Any of them that you had deleted here are back.");
    lines.push(`${say("Not here now", "Not here before")}: ${many(builtInNew, "algorithm")} from the file. ${deleted}`);
  }
  if (builtInGone) lines.push(`Not in the file, so ${builtInGone === 1 ? say("it goes", "it is gone") : say("they go", "they are gone")}: ${many(builtInGone, "built-in algorithm")}.`);
  if (taken.length) lines.push(`${say("Takes", "Took")} your ${settingsText(taken)} from the file.`);
  if (someText(unchanged)) lines.push(`Already here: ${someText(unchanged)}.`);
  if (someText(kept)) lines.push(`Different here: ${someText(kept)}. ${say("The ones here stay as they are.", "The ones here stayed as they were.")}`);
  if (mainsKept.length) {
    const more = mainsKept.length - 10;
    const pairs = more > 0 ? `${mainsKept.slice(0, 10).join(", ")} and ${more} more` : listed(mainsKept);
    lines.push(`The file has another main algorithm for ${pairs}. ${say("What you have as main here stays.", "What you had as main here stayed.")}`);
  }
  if (settingsKept.length) lines.push(`The file has another choice for your ${settingsText(settingsKept)}. ${say("Yours here stays.", "Yours here stayed.")}`);
  if (sessionsEnded) lines.push(`${say("Fills in", "Filled in")} the end of ${many(sessionsEnded, "session")}.`);
  if (attemptsRelinked) lines.push(`${say("Links", "Linked")} ${many(attemptsRelinked, "attempt")} to ${attemptsRelinked === 1 ? "its algorithm" : "their algorithms"} again.`);
  return lines;
}
