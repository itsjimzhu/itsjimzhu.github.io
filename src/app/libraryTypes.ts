/**
 * What the algorithm screens in src/ui/library/ render and call. The controller is in
 * src/app/library/.
 *
 * State is never changed in place: a part whose contents did not change is the same
 * object as before. So a `PairRow` can be compared with `===`.
 */
import type { LetteringScheme } from "../algs/lettering";
import type { PieceKind } from "../algs/stickers";
import type { Algorithm, SettingName, Settings } from "../storage/types";
import type { Counts, ImportSummary } from "../storage/transfer";

export type { Algorithm, Counts, LetteringScheme, PieceKind, SettingName, Settings };

export interface LibraryState {
  /**
   * - "loading": nothing has been read yet, so the rest is empty.
   * - "failed": it could not be read. `trouble` says why.
   * - "closed": the database was closed under the page, so nothing works until a reload.
   */
  status: "loading" | "ready" | "failed" | "closed";
  trouble: string | null;
  /** Something is being read or saved. Actions that change something do nothing meanwhile. */
  busy: boolean;
  message: LibraryMessage | null;
  settings: SettingsView;
  pairs: Record<PieceKind, PairList>;
  sheet: SheetView | null;
  builtIn: BuiltInView;
  backup: BackupView;
}

/** The algorithms that come with the app, for the buffers UF and UFR. */
export interface BuiltInView {
  /** How many the app put in by itself since it was opened, because nothing was saved. */
  putIn: number;
  /** Why they could not be put in or loaded, or null. */
  problem: string | null;
  /** How many of the saved ones are built-in, and as they came. */
  saved: number;
  /** How many of those an earlier version of the app put in, where this one has another. 0 until they are loaded. */
  older: number;
  /** The user's buffers that they are not for. */
  otherBuffers: readonly { kind: PieceKind; buffer: string; for: string }[];
  /** How many pairs without an algorithm they have one for. 0 until they are loaded. */
  fill: number;
  /** For how many pairs they have one that is not in the list, beside others. */
  beside: number;
  /** The user had algorithms already, and has not said whether to add these. */
  offered: boolean;
}

export interface LibraryMessage {
  /** New for each message, so that a repeated one counts as new. */
  id: number;
  kind: "info" | "problem";
  text: string;
}

export interface PairRow {
  /** As in storage/cases.ts, such as "UFR>UBL>FDR". */
  case: string;
  /** In the user's lettering. */
  letters: string;
  first: string;
  second: string;
  /** The main one first, then the oldest first. */
  algorithms: readonly Algorithm[];
  /** Null if there are none, or if none of them has been chosen. */
  main: Algorithm | null;
}

export interface PairList {
  buffer: string;
  /** Every pair for this buffer, sorted by letters. */
  rows: readonly PairRow[];
  /** How many of them have no algorithm. */
  without: number;
  /** Algorithms saved for other buffers of this kind. They are not in `rows`. */
  elsewhere: number;
}

export interface SettingsView {
  /** In use: chosen by the user, or a default. */
  values: Settings;
  chosen: readonly SettingName[];
  /** Saved but unreadable, so the default is used until the user chooses again. */
  damaged: readonly SettingName[];
  /** In the order of the default lettering: by face, then clockwise. */
  stickers: Record<PieceKind, readonly string[]>;
  usualLettering: LetteringScheme;
}

export interface CellNote {
  /** As a spreadsheet names it, such as "D5". */
  cell: string;
  /** The pair's letters. Null if a heading cannot be read. */
  letters: string | null;
  text: string;
  /** What it does instead, or why it cannot be read. */
  note: string | null;
}

export interface SheetReportView {
  /** How many will be saved, `beside` and part of `turned` included. */
  additions: number;
  /** Will be saved, next to a different algorithm for the same pair, which stays the main one. */
  beside: CellNote[];
  /** Will be saved: pairs with several new ones in this sheet. The note says which becomes the main one. */
  several: CellNote[];
  /** Right, but they leave the whole cube turned. Saved, or already there. */
  turned: CellNote[];
  /** These will not be saved. */
  inverse: CellNote[];
  otherPair: CellNote[];
  notACycle: CellNote[];
  unreadable: CellNote[];
  samePiece: CellNote[];
  /** Here as built-in ones. Saving marks them as the user's own, and they stay the main one or not. */
  builtIn: CellNote[];
  /** Here as the user's own, so nothing happens to them. */
  alreadySaved: CellNote[];
  /** The same algorithm again in this sheet, which is saved once. */
  repeated: CellNote[];
  /** Pairs with a blank cell. */
  blank: number;
  headingProblems: string[];
  looksSwapped: boolean;
}

export interface SheetView {
  fileName: string;
  /** Null if the app cannot tell, so ask. */
  kind: PieceKind | null;
  /** The user said which, so it can be changed. */
  asked: boolean;
  /** Null until the kind is known. */
  report: SheetReportView | null;
  /** How many were saved, once they were: the new ones, and `marked`. */
  saved: number | null;
  /** How many of those were here as built-in ones. */
  marked: number;
}

/** What a merge does, with cases written as letters. */
export type MergeView = Omit<ImportSummary, "mainsKept"> & { mainsKept: string[] };

export interface LoadView {
  fileName: string;
  has: Counts;
  /** Settings the user had chosen when the file was made. */
  settings: readonly SettingName[];
  /** What is here now, and would be deleted by "replace". */
  here: Counts;
  hereSettings: readonly SettingName[];
  /** All the algorithms here are built-in ones, which make room for the file's. */
  hereOnlyBuiltIn: boolean;
  /** What a merge would do, or did. */
  merge: MergeView;
  /** How it was loaded, once it was. */
  loaded: "merge" | "replace" | null;
}

export interface SavedFile {
  what: "backup" | "attempts";
  name: string;
  /** Damaged records that are not in the file, in plain English. */
  problems: string[];
  /** The user said that it arrived. The browser does not tell. */
  seen: boolean;
}

export interface BackupView {
  counts: Counts;
  /** ISO time of the last backup that the user said arrived in the downloads. */
  lastAt: string | null;
  /** The data came from a backup file that was loaded here, and none was saved since. */
  fromFile: boolean;
  /** All of what is here is in that file, and nothing has changed since then. */
  upToDate: boolean;
  /** Time for a reminder. */
  due: boolean;
  /** Whether the browser agreed to keep the data. Null if it was not asked yet. */
  keeps: boolean | null;
  saved: SavedFile | null;
  load: LoadView | null;
}

export type TextCheck =
  | { ok: true; endsTurned: boolean }
  | { ok: false; message: string };

/**
 * - "saved"
 * - "refused": `message` says why.
 * - "changed": another tab changed or deleted this algorithm. State shows it as it is now.
 */
export type EditOutcome = "saved" | "refused" | "changed";

/** When practice asks a pair again. */
export type NextReview = { kind: "new" | "due" } | { kind: "later"; on: Date };

/** Failures are shown in `message`. None of these throws or rejects. */
export interface LibraryActions {
  /** Reads everything again, for example because another tab may have changed it. */
  refresh(): Promise<void>;
  dismissMessage(): void;
  /** Reloads the page. */
  reload(): void;

  /** Checks it and saves nothing. */
  openSheet(file: File): Promise<void>;
  setSheetKind(kind: PieceKind): Promise<void>;
  saveSheet(): Promise<void>;
  closeSheet(): void;

  /** Says what is wrong with it for this pair, while it is being typed. Saves nothing. */
  checkText(name: string, text: string): TextCheck;
  addAlgorithm(name: string, text: string): Promise<EditOutcome>;
  /** `seen` is the algorithm as it was on the screen, here and below. */
  editAlgorithm(seen: Algorithm, text: string): Promise<EditOutcome>;
  deleteAlgorithm(seen: Algorithm): Promise<EditOutcome>;
  makeMain(seen: Algorithm): Promise<EditOutcome>;
  endsTurned(algorithm: Algorithm): boolean;
  /** Null if the history cannot be read. */
  nextReview(row: PairRow): Promise<NextReview | null>;

  /** Adds the built-in ones for pairs that have none, or beside others. The main ones stay. */
  addBuiltIn(which: "fill" | "beside"): Promise<void>;
  /** Stops offering them. */
  declineBuiltIn(): Promise<void>;
  /** Deletes all that are as they came, and are in no sheet that the user imported since. */
  removeBuiltIn(): Promise<void>;
  /** The built-in one for this pair. Null if there is none, or it is not loaded yet. */
  builtInFor(name: string): string | null;
  /** Makes it the main one of its pair again. The others stay. */
  putBackBuiltIn(name: string): Promise<void>;

  /** One message for each thing that is wrong. Empty if it can be saved. */
  checkLettering(scheme: LetteringScheme): string[];
  /** Give only what the user changed or confirmed, and the settings that were on the screen. */
  saveSettings(changes: Partial<Settings>, seen: Settings): Promise<EditOutcome>;

  saveBackup(): Promise<void>;
  saveAttempts(): Promise<void>;
  /** The user says that the file is there. */
  confirmFile(): void;
  /** Stops asking whether the file is there. Without an answer it does not count as a backup. */
  closeFile(): void;
  /** Closes the reminder for a week. */
  remindLater(): void;
  /** Checks it and changes nothing. */
  openBackup(file: File): Promise<void>;
  loadBackup(mode: "merge" | "replace"): Promise<void>;
  closeBackup(): void;
}

export interface LibraryController {
  getState(): LibraryState;
  /** Returns the function that stops it. */
  subscribe(listener: () => void): () => void;
  readonly actions: LibraryActions;
}
