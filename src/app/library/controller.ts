/** Joins saved data and the sheet checker to the algorithm screens. See ../libraryTypes.ts. */
import { algOutcome } from "../../algs/effect";
import { MAX_CSV_LENGTH } from "../../algs/csv";
import { DEFAULT_SCHEME, pairLetters, readLettering, type Lettering, type LetteringProblem } from "../../algs/lettering";
import { parseAlg } from "../../algs/notation";
import { checkSheet } from "../../algs/sheet";
import type { KPuzzle } from "../../cube/state";
import { addAlgorithm, deleteAlgorithm, editAlgorithm, listAlgorithms, setMainAlgorithm } from "../../storage/algorithms";
import {
  BUILT_IN_BUFFERS, NOT_LOADED, addBuiltIn, countOlder, declineBuiltIn, firstUse, isOffered, loadBuiltIn, possible, putBackBuiltIn, removeBuiltIn, type BuiltIn,
} from "../../storage/builtIn";
import { pairOf } from "../../storage/cases";
import { exportAttemptsCsv } from "../../storage/csv";
import { STORES, StorageError, done, transact, type StorageProblem } from "../../storage/database";
import { DEFAULT_SETTINGS, readSettings, saveSettings, type SettingsRead } from "../../storage/settings";
import { previewSheet, saveSheet, sheetItems, type SheetItem } from "../../storage/sheet";
import {
  MAX_FILE_LENGTH, exportTraining, importTraining, previewImport, readTrainingFile, type CheckedTraining, type ImportSummary,
} from "../../storage/transfer";
import { listAttempts, listSessions } from "../../storage/history";
import { isDue as isToReview, scheduleOf } from "../../training/schedule";
import { isNew } from "../../training/today";
import { dayAround } from "../day";
import { SETTING_NAMES, type Algorithm, type Settings } from "../../storage/types";
import type {
  BuiltInView, Counts, EditOutcome, LibraryActions, LibraryController, LibraryState, MergeView, NextReview, PairRow, PieceKind, SheetView,
} from "../libraryTypes";
import { isComplete, isDue, isFromFile, printOf, readNote, writeNote, type BackupNote } from "./backupNote";
import { checkText, pairList } from "./pairs";
import { plainProblem } from "./problems";
import { sheetKind, sheetReport, wrongFile } from "./sheets";

/** What it needs from the browser. All of it is replaced in tests. */
export interface LibraryDeps {
  db: IDBDatabase;
  cube: KPuzzle;
  now(): Date;
  storage(): Pick<Storage, "getItem" | "setItem">;
  saveFile(name: string, type: string, text: string): void;
  askToKeepData(): Promise<boolean>;
  reload(): void;
  /** Lets the page draw "Checking…" before a second of work. */
  pause(): Promise<void>;
  /** Off in most tests, which start from nothing. */
  builtIn: boolean;
}

/** A problem the user can do something about, in words for the screen. */
class Refused extends Error {}

/** What to do, after what happened. */
const ADVICE: Partial<Record<StorageProblem, string>> = {
  full: "Delete files or apps you do not need, then try again.",
  failed: "Reload the page, then try again.",
  unavailable: "Open the app in a normal window, then try again.",
  "not-found": "It may have been deleted in another tab. The list is up to date now.",
  invalid: "Nothing was changed.",
};

const CHANGED = "This algorithm was changed in another tab, so nothing was saved. Look at it as it is now, then try again.";
const DELETED = "This algorithm was deleted in another tab, so nothing was changed. The list is up to date now.";
const cannotUse = (why: string) => `${why} Nothing was saved. Correct the sheet, then choose it again.`;
const NONE: Counts = { algorithms: 0, sessions: 0, attempts: 0, solves: 0 };

/** Characters take at most 3 bytes in UTF-8, or 4 for two of them. */
const tooBig = (file: File, characters: number) => file.size > characters * 3;

function letteringOf(settings: Settings): Lettering {
  const result = readLettering(settings.lettering);
  if (!result.ok) throw new Error("Settings are checked when read, so this lettering should be valid.");
  return result.lettering;
}

function letteringMessage(problem: LetteringProblem): string {
  switch (problem.code) {
    case "missing-letter":
      return `${problem.sticker} has no letter.`;
    case "not-one-character":
      return `${problem.sticker} has more than one letter.`;
    case "duplicate-letter":
      return `${problem.stickers.join(" and ")} share the letter ${problem.letter}.`;
    default:
      return `${problem.sticker} is not a sticker that can have a letter.`;
  }
}

const countAll = (db: IDBDatabase): Promise<Counts> =>
  transact(db, "readonly", STORES, async (tx) => {
    const count = (name: keyof Counts) => done(tx.objectStore(name).count());
    const [algorithms, sessions, attempts, solves] = await Promise.all([count("algorithms"), count("sessions"), count("attempts"), count("solves")]);
    return { algorithms, sessions, attempts, solves };
  });

export class Library implements LibraryController {
  readonly actions: LibraryActions;
  readonly #deps: LibraryDeps;
  readonly #listeners = new Set<() => void>();
  #state: LibraryState;
  #lettering: Lettering;
  #note: BackupNote;
  #print = "";
  #messages = 0;
  #reads = 0;
  #latestRead: Promise<void> = Promise.resolve();
  #asked = false;
  #sheet: { csv: string; items: SheetItem[] } | null = null;
  /** The built-in algorithms, once they are loaded. */
  #builtIn: readonly BuiltIn[] = [];
  #algorithms: readonly Algorithm[] = [];
  #load: { training: CheckedTraining; print: string } | null = null;
  /** The data in the last backup file, until the user says that it arrived. */
  #sent: { print: string; at: string; partial: boolean } | null = null;

  constructor(deps: LibraryDeps) {
    this.#deps = deps;
    this.#lettering = letteringOf(DEFAULT_SETTINGS);
    this.#note = readNote(deps.storage);
    const empty = (buffer: string) => ({ buffer, rows: [], without: 0, elsewhere: 0 });
    this.#state = {
      status: "loading",
      trouble: null,
      busy: false,
      message: null,
      settings: {
        values: DEFAULT_SETTINGS,
        chosen: [],
        damaged: [],
        stickers: { edge: Object.keys(DEFAULT_SCHEME.edge), corner: Object.keys(DEFAULT_SCHEME.corner) },
        usualLettering: DEFAULT_SCHEME,
      },
      pairs: { edge: empty(DEFAULT_SETTINGS.edgeBuffer), corner: empty(DEFAULT_SETTINGS.cornerBuffer) },
      sheet: null,
      builtIn: { putIn: 0, problem: null, saved: 0, older: 0, otherBuffers: [], fill: 0, beside: 0, offered: false },
      backup: { counts: NONE, lastAt: this.#note.at, fromFile: isFromFile(this.#note), upToDate: false, due: false, keeps: null, saved: null, load: null },
    };
    this.actions = {
      refresh: () => this.#guarded(() => this.#refresh()),
      dismissMessage: () => this.#set({ message: null }),
      reload: () => this.#deps.reload(),
      openSheet: (file) => this.#work(() => this.#openSheet(file)),
      setSheetKind: (kind) => this.#work(() => this.#setSheetKind(kind)),
      saveSheet: () => this.#work(() => this.#saveSheet()),
      closeSheet: () => {
        this.#sheet = null;
        this.#set({ sheet: null, message: null });
      },
      checkText: (name, text) => checkText(deps.cube, this.#lettering, name, text),
      addAlgorithm: (name, text) => this.#edit(null, () => addAlgorithm(deps.db, deps.cube, { source: "typed", case: name, text })),
      editAlgorithm: (seen, text) => this.#edit(seen, () => editAlgorithm(deps.db, deps.cube, seen, text)),
      deleteAlgorithm: (seen) => this.#edit(seen, () => deleteAlgorithm(deps.db, seen.id), this.#afterDeleting(seen)),
      makeMain: (seen) => this.#edit(seen, () => setMainAlgorithm(deps.db, seen.id)),
      endsTurned: ({ text }) => {
        const parsed = text === null ? null : parseAlg(text);
        return parsed?.ok === true && algOutcome(deps.cube, parsed.alg).endsTurned;
      },
      nextReview: (row) => this.#nextReview(row).catch(() => null),
      addBuiltIn: (which) => this.#work(() => this.#addBuiltIn(which)),
      declineBuiltIn: () => this.#work(async () => {
        await declineBuiltIn(deps.db);
        await this.#refresh();
      }),
      removeBuiltIn: () => this.#work(async () => {
        const count = await removeBuiltIn(deps.db);
        await this.#refresh();
        this.#say("info", `Removed ${count} built-in ${count === 1 ? "algorithm" : "algorithms"}. You can put them back under Import.`);
      }),
      builtInFor: (name) => this.#fitting().find((each) => each.case === name)?.text ?? null,
      putBackBuiltIn: (name) => this.#work(() => this.#putBack(name)),
      checkLettering: (scheme) => {
        const result = readLettering(scheme);
        return result.ok ? [] : result.problems.map(letteringMessage);
      },
      saveSettings: (changes, seen) => this.#saveSettings(changes, seen),
      saveBackup: () => this.#work(() => this.#saveBackup()),
      saveAttempts: () => this.#work(() => this.#saveAttempts()),
      confirmFile: () => this.#confirmFile(),
      closeFile: () => {
        this.#sent = null;
        this.#setBackup({ saved: null });
      },
      remindLater: () => this.#noteDown({ ...this.#note, laterAt: deps.now().toISOString() }),
      openBackup: (file) => this.#work(() => this.#openBackup(file)),
      loadBackup: (mode) => this.#work(() => this.#loadBackup(mode)),
      closeBackup: () => {
        this.#load = null;
        this.#setBackup({ load: null });
      },
    };
  }

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** The database was closed under the page. Nothing works after that. */
  closed(): void {
    this.#set({ status: "closed", trouble: new StorageError("closed").message });
  }

  #set(part: Partial<LibraryState>): void {
    this.#state = { ...this.#state, ...part };
    for (const listener of [...this.#listeners]) listener();
  }

  #setBackup(part: Partial<LibraryState["backup"]>): void {
    this.#set({ backup: { ...this.#state.backup, ...part } });
  }

  #say(kind: "info" | "problem", text: string): void {
    this.#set({ message: { id: ++this.#messages, kind, text } });
  }

  #fail(error: unknown): void {
    if (error instanceof StorageError && error.code === "closed") return this.closed();
    if (error instanceof StorageError) {
      return this.#say("problem", [error.message, ADVICE[error.code]].filter(Boolean).join(" "));
    }
    if (error instanceof Refused) return this.#say("problem", error.message);
    console.error(error);
    this.#say("problem", "Something went wrong in the app. Reload the page, then try again.");
  }

  async #guarded(job: () => Promise<void>): Promise<void> {
    try {
      await job();
    } catch (error) {
      this.#fail(error);
    }
  }

  /** One at a time, so that two taps cannot save twice. */
  async #work(job: () => Promise<void>): Promise<void> {
    if (this.#state.busy || this.#state.status !== "ready") return;
    this.#set({ busy: true, message: null });
    await this.#guarded(job);
    this.#set({ busy: false });
  }

  /** When it ends, state is at least as new as the call. */
  #refresh(): Promise<void> {
    return (this.#latestRead = this.#readAll());
  }

  async #readAll(): Promise<void> {
    if (this.#state.status === "closed") return;
    const { db, now, builtIn } = this.#deps;
    const turn = ++this.#reads;
    const first = builtIn ? await firstUse(db) : { putIn: 0, problem: null };
    let read: SettingsRead, algorithms: Algorithm[], counts: Counts, offered: boolean;
    try {
      [read, algorithms, counts, offered] = await Promise.all([readSettings(db), listAlgorithms(db), countAll(db), isOffered(db)]);
    } catch (error) {
      if (this.#state.status !== "loading" || (error instanceof StorageError && error.code === "closed")) throw error;
      const why = error instanceof StorageError ? error.message : "The saved data could not be read.";
      this.#set({ status: "failed", trouble: why });
      return;
    }
    // A newer read has the newer data. This page may also have been closed meanwhile.
    if (turn !== this.#reads) return this.#latestRead;
    if ((this.#state.status as string) === "closed") return;

    const { settings, saved, damaged } = read;
    const before = this.#state;
    const print = printOf(read, algorithms, counts);
    const isNew = print !== this.#print;
    this.#print = print;
    this.#lettering = letteringOf(settings);
    this.#algorithms = algorithms;
    const builtInView = this.#builtInView({ ...before.builtIn, ...first, offered }, settings);
    const list = (kind: PieceKind, buffer: string) => pairList(buffer, this.#lettering, algorithms, before.pairs[kind]);
    this.#set({
      status: "ready",
      settings: { ...before.settings, values: settings, chosen: saved, damaged },
      pairs: isNew || before.status !== "ready"
        ? { corner: list("corner", settings.cornerBuffer), edge: list("edge", settings.edgeBuffer) }
        : before.pairs,
      builtIn: builtInView,
      backup: {
        ...before.backup,
        counts,
        lastAt: this.#note.at,
        fromFile: isFromFile(this.#note),
        upToDate: isComplete(this.#note, print),
        due: isDue(this.#note, print, this.#own(counts, builtInView.saved), now()),
      },
    });
    if (builtIn && !this.#builtIn.length && builtInView.otherBuffers.length < 2) void this.#loadBuiltIn();
    // Its letters, buffer or what is already saved may be different now.
    if (isNew && before.sheet?.report && before.sheet.saved === null) await this.#checkSheet(before.sheet);
  }

  // The built-in algorithms

  /** After the page is there, because only the offers need them. */
  async #loadBuiltIn(): Promise<void> {
    let problem: string | null = null;
    try {
      this.#builtIn = await loadBuiltIn();
    } catch {
      problem = NOT_LOADED;
    }
    const { builtIn, settings } = this.#state;
    this.#set({ builtIn: this.#builtInView({ ...builtIn, problem: problem ?? builtIn.problem }, settings.values) });
  }

  /** Those for the user's buffers. */
  #fitting({ cornerBuffer, edgeBuffer } = this.#state.settings.values): readonly BuiltIn[] {
    const buffers = { corner: cornerBuffer, edge: edgeBuffer };
    return this.#builtIn.filter(({ kind }) => buffers[kind] === BUILT_IN_BUFFERS[kind]);
  }

  #builtInView(base: BuiltInView, settings: Settings): BuiltInView {
    const set = this.#fitting(settings);
    const { fill, beside } = possible(set, this.#algorithms);
    const buffers = [["corner", settings.cornerBuffer], ["edge", settings.edgeBuffer]] as const;
    return {
      ...base,
      saved: this.#algorithms.filter(({ source }) => source === "built-in").length,
      older: countOlder(set, this.#algorithms),
      otherBuffers: buffers.filter(([kind, buffer]) => buffer !== BUILT_IN_BUFFERS[kind]).map(([kind, buffer]) => ({ kind, buffer, for: BUILT_IN_BUFFERS[kind] })),
      fill: fill.length,
      beside: beside.length,
    };
  }

  /** What only this browser has. */
  #own = (counts: Counts, builtIn: number): Counts => ({ ...counts, algorithms: counts.algorithms - builtIn });

  async #addBuiltIn(which: "fill" | "beside"): Promise<void> {
    const { older } = this.#state.builtIn;
    const count = await addBuiltIn(this.#deps.db, this.#fitting(), which);
    await this.#refresh();
    const what = `Added ${count} built-in ${count === 1 ? "algorithm" : "algorithms"}`;
    this.#say("info", which === "fill" ? `${what}.` : older ? `${what} beside those you have. The main ones stay.` : `${what} beside yours. Your main ones stay.`);
  }

  async #putBack(name: string): Promise<void> {
    const builtIn = this.#fitting().find((each) => each.case === name);
    if (!builtIn) return;
    await putBackBuiltIn(this.#deps.db, builtIn);
    await this.#refresh();
    const all = this.#algorithms.filter((each) => each.case === name);
    const others = all.length - 1;
    if (countOlder([builtIn], all)) {
      return this.#say("info", `The newer built-in one is the main one now. ${others === 1 ? "The older one is" : "The others are"} still here.`);
    }
    this.#say("info", `The built-in one is back, as the main one.${others ? ` ${others === 1 ? "Your other one is" : "Your others are"} still here.` : ""}`);
  }

  // Sheets

  async #read(file: File, characters: number, tooBigText: string): Promise<string> {
    if (tooBig(file, characters)) throw new Refused(tooBigText);
    try {
      return await file.text();
    } catch {
      throw new Refused("This file could not be read. Choose it again. If that does not help, copy it to this device first.");
    }
  }

  async #openSheet(file: File): Promise<void> {
    const csv = await this.#read(file, MAX_CSV_LENGTH, "This file is too large to be one sheet. Export only the sheet with corners, or the one with edges, as CSV.");
    const problem = wrongFile(csv);
    if (problem) throw new Refused(problem);
    const kind = sheetKind(csv);
    this.#sheet = { csv, items: [] };
    const sheet: SheetView = { fileName: file.name, kind, asked: kind === null, report: null, saved: null, marked: 0 };
    this.#set({ sheet: null });
    if (kind) return this.#checkSheet(sheet);
    // Ask only about a sheet that can be read as one of them.
    await this.#deps.pause();
    const { edgeBuffer, cornerBuffer } = this.#state.settings.values;
    const results = [cornerBuffer, edgeBuffer].map((buffer) => checkSheet(this.#deps.cube, csv, { buffer, lettering: this.#lettering }));
    const [first] = results;
    if (!first.ok && !results[1].ok) throw new Refused(cannotUse(first.message.replace("a corner sticker", "a sticker")));
    this.#set({ sheet });
  }

  async #setSheetKind(kind: PieceKind): Promise<void> {
    const { sheet } = this.#state;
    if (sheet) await this.#checkSheet({ ...sheet, kind });
  }

  async #checkSheet(sheet: SheetView): Promise<void> {
    const open = this.#sheet;
    if (!open || !sheet.kind) return;
    const { db, cube, pause } = this.#deps;
    await pause();
    const { edgeBuffer, cornerBuffer } = this.#state.settings.values;
    const result = checkSheet(cube, open.csv, { buffer: sheet.kind === "edge" ? edgeBuffer : cornerBuffer, lettering: this.#lettering });
    if (!result.ok) {
      // A wrong answer to "corners or edges?" can be corrected, so keep the file for that.
      if (sheet.asked) this.#set({ sheet: { ...sheet, kind: null, report: null } });
      throw new Refused(cannotUse(result.message));
    }
    const preview = await previewSheet(db, cube, result.report);
    if (this.#sheet !== open) return;
    open.items = sheetItems(preview);
    this.#set({ sheet: { ...sheet, report: sheetReport(preview, this.#lettering) } });
  }

  async #saveSheet(): Promise<void> {
    const { sheet } = this.#state;
    if (!sheet?.report || !this.#sheet || sheet.saved !== null) return;
    const { added, marked } = await saveSheet(this.#deps.db, this.#sheet.items);
    this.#set({ sheet: { ...sheet, saved: added.length + marked.length, marked: marked.length } });
    this.#keepData();
    await this.#refresh();
  }

  // Algorithms

  /** All attempts are needed for one pair: its dates depend on his usual times, and on how many others come back that day. */
  async #nextReview({ case: name, main }: PairRow): Promise<NextReview> {
    const { db, cube, now } = this.#deps;
    const [sessions, attempts] = await Promise.all([listSessions(db), listAttempts(db)]);
    const nowMs = now().getTime();
    const schedule = scheduleOf(cube, sessions, attempts, { algorithms: this.#algorithms, nowMs });
    if (isNew(schedule, { case: name, algorithmId: main?.id ?? null })) return { kind: "new" };
    const card = schedule.cards.get(name)!;
    if (isToReview(card, nowMs, dayAround(now()).endMs)) return { kind: "due" };
    return { kind: "later", on: new Date(dayAround(new Date(card.dueAt!)).startMs) };
  }

  /**
   * Makes one change to an algorithm, unless it is no longer as it was on the screen.
   * Returns what became of it, and says so if it was not done.
   */
  async #edit(
    seen: Algorithm | null,
    change: () => Promise<void | { ok: true; endsTurned: boolean } | { ok: false; message: string }>,
    success: () => string | null = () => null,
  ): Promise<EditOutcome> {
    const { db } = this.#deps;
    let outcome: EditOutcome = "refused";
    await this.#work(async () => {
      if (seen) {
        const now = (await listAlgorithms(db, seen.case)).find(({ id }) => id === seen.id);
        if (now?.text !== seen.text) {
          await this.#refresh();
          outcome = "changed";
          throw new Refused(now ? CHANGED : DELETED);
        }
      }
      const result = await change();
      if (result && !result.ok) throw new Refused(result.message);
      outcome = "saved";
      await this.#refresh();
      const turned = result && result.endsTurned ? "Saved. It leaves the whole cube turned, so turn the cube back before the next pair." : null;
      const text = turned ?? success();
      if (text) this.#say("info", text);
      if (!seen) this.#keepData();
    });
    return outcome;
  }

  #afterDeleting(seen: Algorithm) {
    return () => {
      const row = Object.values(this.#state.pairs).flatMap(({ rows }) => rows).find((each) => each.case === seen.case);
      if (!row?.algorithms.length || row.main) return "Deleted.";
      return `Deleted. ${row.letters} has no main algorithm now. Choose one with Make main.`;
    };
  }

  /** Asked once, and only when there is something to keep. The browser may ask the user. */
  #keepData(): void {
    if (this.#asked) return;
    this.#asked = true;
    this.#deps.askToKeepData().then((keeps) => this.#setBackup({ keeps }), () => {});
  }

  // Settings

  async #saveSettings(changes: Partial<Settings>, seen: Settings): Promise<EditOutcome> {
    let outcome: EditOutcome = "refused";
    await this.#work(async () => {
      const result = await saveSettings(this.#deps.db, changes, seen);
      await this.#refresh();
      if (result.ok) {
        outcome = "saved";
        return;
      }
      const { values } = this.#state.settings;
      const changed = SETTING_NAMES.some((name) => name in changes && JSON.stringify(values[name]) !== JSON.stringify(seen[name]));
      if (!changed) throw new Refused(result.message);
      outcome = "changed";
      throw new Refused("This setting was changed in another tab, so nothing was saved. It is shown as it is now. Change it again if it is wrong.");
    });
    return outcome;
  }

  // Backups

  #fileName(what: string, ending: string): string {
    const now = this.#deps.now();
    const two = (n: number) => String(n).padStart(2, "0");
    const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join("-");
    return `smart-cube-${what}-${day}-${two(now.getHours())}${two(now.getMinutes())}.${ending}`;
  }

  async #saveBackup(): Promise<void> {
    const { db, cube, saveFile, pause, now } = this.#deps;
    await pause();
    await this.#refresh();
    const { json, problems } = await exportTraining(db, cube);
    const name = this.#fileName("backup", "json");
    saveFile(name, "application/json", json);
    this.#sent = { print: this.#print, at: now().toISOString(), partial: problems.length > 0 };
    this.#setBackup({ saved: { what: "backup", name, problems: this.#inWords(problems), seen: false } });
  }

  async #saveAttempts(): Promise<void> {
    const { db, saveFile, pause } = this.#deps;
    await pause();
    const { csv, problems } = await exportAttemptsCsv(db);
    const name = this.#fileName("attempts", "csv");
    saveFile(name, "text/csv", csv);
    this.#sent = null;
    this.#setBackup({ saved: { what: "attempts", name, problems: this.#inWords(problems), seen: false } });
  }

  #confirmFile(): void {
    const { saved } = this.#state.backup;
    if (!saved) return;
    this.#setBackup({ saved: { ...saved, seen: true } });
    if (this.#sent) this.#noteDown({ ...this.#sent, laterAt: null });
    this.#sent = null;
  }

  #noteDown(note: BackupNote): void {
    this.#note = note;
    writeNote(this.#deps.storage, note);
    const { counts } = this.#state.backup;
    this.#setBackup({
      lastAt: note.at,
      fromFile: isFromFile(note),
      upToDate: isComplete(note, this.#print),
      due: isDue(note, this.#print, this.#own(counts, this.#state.builtIn.saved), this.#deps.now()),
    });
  }

  async #openBackup(file: File): Promise<void> {
    const { cube, pause } = this.#deps;
    this.#load = null;
    this.#setBackup({ load: null });
    await pause();
    const json = await this.#read(file, MAX_FILE_LENGTH, "This file is too large to be a backup from this app. Choose the .json file that you saved here.");
    const result = readTrainingFile(cube, json);
    if (!result.ok) {
      const more = result.problems.length - 1;
      const rest = more ? ` There ${more === 1 ? "is 1 more problem" : `are ${more} more problems`}.` : "";
      throw new Refused(`${this.#inWords(result.problems.slice(0, 1))[0]}${rest} Nothing was changed. Choose the .json file that you saved here, or an older backup.`);
    }
    await this.#previewLoad(file.name, result.training);
  }

  async #previewLoad(fileName: string, training: CheckedTraining): Promise<void> {
    await this.#refresh();
    const merge = await previewImport(this.#deps.db, training, "merge");
    this.#load = { training, print: this.#print };
    const { algorithms, sessions, attempts, solves } = training;
    this.#setBackup({
      load: {
        fileName,
        has: { algorithms: algorithms.length, sessions: sessions.length, attempts: attempts.length, solves: solves.length },
        settings: training.settingsChosen,
        here: this.#state.backup.counts,
        hereSettings: this.#state.settings.chosen,
        hereOnlyBuiltIn: algorithms.length > 0 && this.#hasOnlyBuiltIn(),
        merge: this.#asLetters(merge),
        loaded: null,
      },
    });
  }

  #hasOnlyBuiltIn(): boolean {
    return this.#algorithms.length > 0 && this.#algorithms.length === this.#state.builtIn.saved;
  }

  #inWords(problems: readonly string[]): string[] {
    return problems.map((problem) => plainProblem(problem, this.#lettering));
  }

  #asLetters(summary: ImportSummary): MergeView {
    const mainsKept = summary.mainsKept.map((name) => {
      const pair = pairOf(name);
      return pair ? pairLetters(this.#lettering, pair) : name;
    });
    return { ...summary, mainsKept };
  }

  async #loadBackup(mode: "merge" | "replace"): Promise<void> {
    const { load } = this.#state.backup;
    if (!this.#load || !load || load.loaded) return;
    const { training, print } = this.#load;
    const { db, pause } = this.#deps;
    await pause();
    await this.#refresh();
    if (this.#print !== print) {
      await this.#previewLoad(load.fileName, training);
      throw new Refused("The saved data was changed in another tab, so nothing was loaded. Look at what will happen now, then choose again.");
    }
    // Only built-in ones make room for the file's, so that counts as empty.
    const wasEmpty = load.hereOnlyBuiltIn
      ? !load.here.sessions && !load.here.attempts && !load.here.solves && !load.hereSettings.length
      : this.#print === printOf({ settings: DEFAULT_SETTINGS, saved: [], damaged: [], problems: [] }, [], NONE);
    const summary = await importTraining(db, training, mode);
    this.#load = null;
    await this.#refresh();
    this.#setBackup({ load: { ...load, merge: this.#asLetters(summary), loaded: mode } });
    this.#keepData();
    // Everything here is in that file, so there is nothing to remind about, and for a week not of small changes either.
    if (mode === "replace" || wasEmpty) this.#noteDown({ at: null, print: this.#print, laterAt: this.#deps.now().toISOString(), partial: false });
  }
}
