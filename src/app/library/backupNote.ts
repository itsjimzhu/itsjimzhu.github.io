/**
 * When the user last had a backup of everything, to know when to remind them. It is kept
 * outside the database, because it is about this browser and must not be in a backup.
 */
import type { SettingsRead } from "../../storage/settings";
import type { Algorithm } from "../../storage/types";
import type { Counts } from "../libraryTypes";

export const BACKUP_KEY = "smart-cube-trainer:backup";

export interface BackupNote {
  /** When the user said that the file arrived. Null if the data came from a file instead. */
  at: string | null;
  /** The data at that time, from `printOf`. */
  print: string | null;
  /** When the user closed the reminder, or loaded a backup. */
  laterAt: string | null;
  /** The file left something out, such as damaged data. So it is no full copy, though nothing may have changed. */
  partial: boolean;
}

const NOTHING: BackupNote = { at: null, print: null, laterAt: null, partial: false };

type Store = () => Pick<Storage, "getItem" | "setItem">;

const isDate = (value: unknown) => typeof value === "string" && !Number.isNaN(Date.parse(value));

/** `store` is a function because a browser can throw as soon as `localStorage` is read. */
export function readNote(store: Store): BackupNote {
  try {
    const { at, print, laterAt, partial } = JSON.parse(store().getItem(BACKUP_KEY) ?? "{}");
    return { at: isDate(at) ? at : null, print: typeof print === "string" ? print : null, laterAt: isDate(laterAt) ? laterAt : null, partial: partial === true };
  } catch {
    return NOTHING;
  }
}

/** If the browser refuses, the worst that happens is another reminder. */
export function writeNote(store: Store, note: BackupNote): void {
  try {
    store().setItem(BACKUP_KEY, JSON.stringify(note));
  } catch {
    // See above.
  }
}

/** Whether the file has everything that is here now. */
export const isComplete = (note: BackupNote, print: string): boolean => note.print === print && !note.partial;
/** Whether the data came from a file, and no backup was saved since. */
export const isFromFile = ({ at, print }: BackupNote): boolean => at === null && print !== null;

/** Short text that changes when the data does. Not proof against attempts, only for reminders and warnings. */
export function printOf({ settings, saved }: SettingsRead, algorithms: readonly Algorithm[], { solves, ...counts }: Counts): string {
  const text = JSON.stringify([
    saved.map((name) => settings[name]),
    // Marking a built-in one as the user's own is a change too. Without built-in ones the text is as it always was.
    algorithms.map(({ id, text, isMain, source }) => [id, text, isMain, ...(source === "built-in" ? [source] : [])]),
    counts,
    // Without any, the text is as it was before there were solves.
    ...(solves ? [solves] : []),
  ]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}-${(hash >>> 0).toString(16)}`;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Less than this is quickly done again. */
const WORTH_KEEPING = 10;

/** At most once a week, and only if something would be lost. `counts` is without the built-in algorithms, which the app has. */
export function isDue(note: BackupNote, print: string, counts: Counts, now: Date): boolean {
  if (note.print === print || counts.algorithms + counts.attempts + counts.solves < WORTH_KEEPING) return false;
  const last = Math.max(...[note.at, note.laterAt].map((time) => (time ? Date.parse(time) : -Infinity)));
  // The device's clock may have been corrected since.
  return Math.abs(now.getTime() - last) > WEEK_MS;
}
