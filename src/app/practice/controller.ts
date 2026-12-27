/**
 * The practice page behind its screens: reads what is saved, remembers what he chose, and
 * runs one drill at a time. The drill itself is in drill.ts.
 */
import { readLettering, type Lettering } from "../../algs/lettering";
import type { KPuzzle } from "../../cube/state";
import type { Clock } from "../../device/simulated";
import { listAlgorithms } from "../../storage/algorithms";
import { BUILT_IN_BUFFERS, firstUse, type FirstUse } from "../../storage/builtIn";
import { StorageError } from "../../storage/database";
import { listAttempts, listSessions } from "../../storage/history";
import { DEFAULT_SETTINGS as DEFAULT_SAVED, readSettings, saveSettings, type SettingsRead } from "../../storage/settings";
import type { Algorithm } from "../../storage/types";
import { DEFAULT_SETTINGS, type TrainingSettings } from "../../training/settings";
import type { SmartCubeLab } from "../lab";
import type { Choice, DrillView, EndView, Hold, Options, PairChip, PracticeActions, PracticeController, PracticeState, SavingView, SetupView } from "../practiceTypes";
import { Drill, keep, leavesTurned } from "./drill";
import { candidatesFor, pastOf, pick, type Candidate, type Past } from "./pick";
import { readRemembered, writeRemembered, type Remembered } from "./remember";
import { PATIENCE_MS } from "./times";

export interface PracticeOptions {
  db: IDBDatabase;
  cube: KPuzzle;
  lab: SmartCubeLab;
  /** `now` must be the clock of the cube's events, `performance.now()`. */
  clock: Clock;
  wallClock: () => Date;
  app: { version: string; commit: string | null };
  storage: () => Pick<Storage, "getItem" | "setItem">;
  /** Any whole number, for choosing pairs. */
  seed: () => number;
  /** Asks the browser not to throw the saved data away. */
  askToKeepData: () => Promise<boolean>;
  /** A pair to practise now, once, without changing what he chose here. */
  only?: string | null;
  /** Whether to put in the built-in algorithms if nothing was ever saved. Off in most tests. */
  builtIn: boolean;
}

const NO_DRILL: DrillView = {
  phase: "waiting", pausedIdle: false, trouble: null, prompt: null, didOther: false, retry: null, queued: false, notConfirming: false, feedback: null,
  right: 0, done: 0, hold: DEFAULT_SAVED.hold, otherHold: null,
};
const NO_END: EndView = {
  done: 0, right: 0, recovered: 0, turnedBefore: 0, hinted: 0, skipped: 0, notCounted: 0, recallMs: null, executionMs: null, onePair: false, again: [], settling: false,
};
const ALL_SAVED: SavingView = { problem: null, waiting: 0, lost: 0 };

export class Practice implements PracticeController {
  readonly actions: PracticeActions;
  #options: PracticeOptions;
  #listeners = new Set<() => void>();
  #remembered: Remembered;
  #only: string | null;
  #read: SettingsRead = { settings: DEFAULT_SAVED, saved: [], damaged: [], problems: [] };
  #lettering: Lettering;
  #algorithms: readonly Algorithm[] = [];
  #firstUse: FirstUse = { putIn: 0, problem: null };
  /** Null until it is read. */
  #past: Map<string, Past> | null = null;
  #candidates: Record<Choice["kind"], Candidate[]> = { corner: [], edge: [] };
  /** By the algorithm's text, because working it out for hundreds takes a moment. */
  #turned = new Map<string, boolean>();
  #drill: Drill | null = null;
  /** Those before it that may still have something to save. */
  #older: Drill[] = [];
  #reading: object | null = null;
  /** A new hold is being saved. */
  #changingHold = false;
  #hidden = false;
  #closed = false;
  #state: PracticeState;

  constructor(options: PracticeOptions) {
    this.#options = options;
    this.#remembered = readRemembered(options.storage);
    this.#only = options.only ?? null;
    this.#lettering = letteringOf(this.#read);
    this.#state = {
      status: "loading", trouble: null, stage: "setup", setup: this.#setup(false), drill: NO_DRILL, end: NO_END, saving: ALL_SAVED, problem: null,
    };
    this.actions = {
      refresh: () => void this.#refresh(),
      setKind: (kind) => this.#choose({ kind }),
      setWhich: (which) => this.#choose({ which }),
      setSize: (size) => this.#choose({ size }),
      toggleLetter: (sticker) => this.#toggle("letters", sticker),
      togglePair: (name) => this.#toggle("picked", name),
      clearPicked: () => this.#choose({ picked: { ...this.#remembered.choice.picked, [this.#remembered.choice.kind]: [] } }),
      chooseOwn: () => this.#choose({}),
      setOptions: (changes) => this.#remember({ options: { ...this.#remembered.options, ...changes } }),
      changeHold: (open) => void (this.#changingHold || this.#set({ setup: this.#setup(open), problem: null })),
      saveHold: (hold) => void this.#saveHold(hold),
      start: () => {
        // Not while a hold is being chosen: he may think that it is used already.
        if (!this.#state.setup.changingHold) this.#start(this.#pick().chosen);
      },
      practiseAgain: (which) => {
        const { again } = this.#state.end;
        const cases = this.#drill?.cases ?? [];
        this.#start(which === "same" ? cases : cases.filter((each) => again.some((missed) => missed.case === each.case)));
      },
      resume: () => {
        this.#connect();
        this.#drill?.resume();
      },
      useOtherHold: () => void this.#useOtherHold(),
      showAlgorithm: (prompt) => this.#drill?.act("show-algorithm", prompt),
      skip: (prompt) => this.#drill?.act("skip", prompt),
      retry: (prompt, action) => this.#drill?.act(action, prompt),
      pause: () => this.#drill?.pause(),
      finish: () => {
        if (this.#state.stage !== "drill") return;
        this.#set({ stage: "end" });
        this.#drill!.finish();
      },
      toSetup: () => {
        if (this.#state.stage !== "end") return;
        this.#only = null;
        this.#set({ stage: "setup", setup: this.#setup() });
        void this.#refresh();
      },
      saveAgain: () => this.#drills().forEach((drill) => drill.saveAgain()),
    };
  }

  getState = (): PracticeState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Call this whenever the page is hidden or shown. */
  setHidden(hidden: boolean): void {
    if (hidden === this.#hidden) return;
    this.#hidden = hidden;
    this.#drill?.setHidden(hidden);
    // Another tab may have changed something.
    if (!hidden && this.#state.stage === "setup") void this.#refresh();
  }

  /** The letters of this prompt were being said until now: see speech.ts. */
  said(prompt: number): void {
    this.#drill?.said(prompt);
  }

  /** The page is gone. Attempts that only wait for the cube to confirm them are still saved. */
  close(): void {
    this.#closed = true;
    this.#reading = null;
    this.#listeners.clear();
    this.#drill?.finish();
  }

  // Reading

  async #refresh(): Promise<void> {
    const { db, builtIn } = this.#options;
    const reading = (this.#reading = {});
    try {
      const first = builtIn ? await firstUse(db) : this.#firstUse;
      if (reading !== this.#reading) return;
      this.#firstUse = first;
      const [read, algorithms] = await Promise.all([readSettings(db), listAlgorithms(db)]);
      if (reading !== this.#reading) return;
      this.#read = read;
      this.#algorithms = algorithms;
      this.#lettering = letteringOf(read);
      this.#findCandidates();
      this.#set({ status: "ready", trouble: null, setup: this.#setup() });
      // Not worth waiting for: it can be long.
      const [sessions, attempts] = await Promise.all([listSessions(db), listAttempts(db)]);
      if (reading !== this.#reading) return;
      this.#past = pastOf(sessions, attempts);
      this.#set({ setup: this.#setup() });
    } catch (error) {
      if (reading !== this.#reading) return;
      const trouble = error instanceof StorageError ? error.message : new StorageError("failed").message;
      this.#set({ status: "failed", trouble });
    }
  }

  #findCandidates(): void {
    const { cornerBuffer, edgeBuffer } = this.#read.settings;
    this.#candidates = {
      corner: candidatesFor(cornerBuffer, this.#lettering, this.#algorithms),
      edge: candidatesFor(edgeBuffer, this.#lettering, this.#algorithms),
    };
  }

  // Setting up

  /** What he chose, or the one pair he came for. */
  #choice(): Choice {
    const { choice } = this.#remembered;
    const kind = (["corner", "edge"] as const).find((each) => this.#onlyIn(each));
    return kind ? { ...choice, kind, which: "picked", picked: { ...choice.picked, [kind]: [this.#only!] } } : choice;
  }

  #onlyIn(kind: Choice["kind"]): Candidate | null {
    return this.#candidates[kind].find((each) => each.case === this.#only) ?? null;
  }

  #pick() {
    const { options } = this.#remembered;
    const choice = this.#choice();
    return pick(this.#candidates[choice.kind], this.#past ?? new Map(), choice, options.besideInverse);
  }

  #setup(changingHold = this.#state.setup.changingHold): SetupView {
    const { options } = this.#remembered;
    const choice = this.#choice();
    const pairs = this.#candidates[choice.kind];
    const { chosen, matching } = this.#pick();
    const past = this.#past;
    const count = (is: (past: Past) => boolean) => past && pairs.filter((each) => past.has(each.case) && is(past.get(each.case)!)).length;
    const legal = choice.kind === "corner" ? 378 : 440;
    return {
      choice,
      options,
      pairs,
      without: legal - pairs.length,
      firsts: [...new Map(pairs.map(({ first, firstLetter }) => [first, { sticker: first, letter: firstLetter }])).values()],
      missed: count(({ misses }) => misses > 0),
      timed: count(({ timeMs }) => timeMs !== null),
      chosen,
      only: this.#onlyIn(choice.kind),
      matching,
      fresh: past ? chosen.filter((each) => !past.get(each.case)?.everRight).length : 0,
      turned: chosen.filter((each) => this.#isTurned(each)).map(({ letters }) => letters),
      hold: this.#read.settings.hold,
      holdChosen: this.#read.saved.includes("hold"),
      changingHold,
      builtIn: this.#builtIn(choice.kind),
    };
  }

  #builtIn(kind: Choice["kind"]): SetupView["builtIn"] {
    const { putIn, problem } = this.#firstUse;
    const { cornerBuffer, edgeBuffer } = this.#read.settings;
    const buffer = kind === "corner" ? cornerBuffer : edgeBuffer;
    return {
      putIn: this.#algorithms.some(({ source }) => source === "built-in") ? putIn : 0,
      problem,
      otherBuffer: buffer === BUILT_IN_BUFFERS[kind] ? null : { buffer, for: BUILT_IN_BUFFERS[kind] },
    };
  }

  #isTurned({ algorithm }: Candidate): boolean {
    const key = algorithm.text ?? "";
    let turned = this.#turned.get(key);
    if (turned === undefined) this.#turned.set(key, (turned = leavesTurned(this.#options.cube, algorithm)));
    return turned;
  }

  #choose(changes: Partial<Choice>): void {
    this.#only = null;
    this.#remember({ choice: { ...this.#remembered.choice, ...changes } });
  }
  #toggle(list: "letters" | "picked", name: string): void {
    const { choice } = this.#remembered;
    const now = choice[list][choice.kind];
    const next = now.includes(name) ? now.filter((each) => each !== name) : [...now, name];
    this.#choose({ [list]: { ...choice[list], [choice.kind]: next } });
  }
  #remember(changes: Partial<{ choice: Choice; options: Options }>): void {
    this.#remembered = { ...this.#remembered, ...changes };
    writeRemembered(this.#options.storage, this.#remembered);
    this.#set({ setup: this.#setup() });
  }

  /** Says what went wrong, if anything. The next round uses it at once, not only once everything was read again. */
  async #storeHold(hold: Hold): Promise<string | null> {
    this.#changingHold = true;
    try {
      const result = await saveSettings(this.#options.db, { hold }, this.#read.settings);
      if (!result.ok) return result.message;
      this.#read = { ...this.#read, settings: result.value, saved: [...new Set([...this.#read.saved, "hold" as const])] };
      return null;
    } catch (error) {
      return error instanceof StorageError ? error.message : new StorageError("failed").message;
    } finally {
      this.#changingHold = false;
    }
  }

  async #saveHold(hold: Hold): Promise<void> {
    if (this.#changingHold) return;
    const problem = await this.#storeHold(hold);
    if (this.#closed) return;
    this.#set({ problem, ...(problem === null && { setup: this.#setup(false) }) });
    // Also after a refusal, to show what it is now.
    if (this.#state.stage === "setup") await this.#refresh();
  }

  // Drilling

  /** Must run inside the click. */
  #connect(): void {
    const { lab } = this.#options;
    if (lab.getState().connection.status === "disconnected") lab.actions.connect();
  }

  #start(cases: readonly Candidate[]): void {
    if (cases.length === 0 || this.#state.stage === "drill" || this.#state.status !== "ready") return;
    const { askToKeepData } = this.#options;
    this.#connect();
    void askToKeepData();
    this.#begin(cases);
  }

  #begin(cases: readonly Candidate[]): void {
    const { db, cube, lab, clock, wallClock, app, seed } = this.#options;
    if (this.#drill) this.#older.push(this.#drill);
    this.#older = this.#older.filter((drill) => drill.end.settling || drill.saving.waiting > 0);
    this.#drill = null;
    const drill = new Drill({
      db, cube, lab, clock, wallClock, app, seed, cases,
      settings: this.#read.settings,
      training: this.#training(),
      lettering: this.#lettering,
      hidden: this.#hidden,
      onChange: () => this.#follow(),
    });
    this.#drill = drill;
    this.#set({ stage: "drill", drill: drill.view, problem: null, setup: this.#setup(false) });
    this.#follow();
  }

  /** The pairs so far stay saved as they were judged. The new round counts from nothing. */
  async #useOtherHold(): Promise<void> {
    const drill = this.#drill;
    const hold = drill?.view.otherHold;
    if (!drill || !hold || this.#state.stage !== "drill" || this.#changingHold) return;
    this.#connect();
    const problem = await this.#storeHold(hold);
    // He may have finished meanwhile.
    if (this.#closed || drill !== this.#drill || this.#state.stage !== "drill") return;
    if (problem !== null) return this.#set({ problem });
    drill.finish();
    this.#begin(drill.cases);
  }

  #training(): TrainingSettings {
    const { patience, timeLimitS, besideInverse } = this.#remembered.options;
    const judgeMs = PATIENCE_MS[patience];
    return {
      ...DEFAULT_SETTINGS,
      hold: this.#read.settings.hold,
      judgeMs,
      judgeRepeatedMs: Math.max(DEFAULT_SETTINGS.judgeRepeatedMs, judgeMs),
      timeLimitMs: timeLimitS === null ? null : timeLimitS * 1000,
      besideInverse,
    };
  }

  #drills(): Drill[] {
    return this.#drill ? [...this.#older, this.#drill] : this.#older;
  }

  /** Something in a drill changed. Called at every turn, so it does little when nothing on the screen did. */
  #follow(): void {
    const drill = this.#drill;
    if (!drill || this.#closed) return;
    const savings = this.#drills().map((each) => each.saving);
    const saving: SavingView = {
      problem: savings.find(({ problem }) => problem !== null)?.problem ?? null,
      waiting: savings.reduce((sum, { waiting }) => sum + waiting, 0),
      lost: savings.reduce((sum, { lost }) => sum + lost, 0),
    };
    const { stage, end } = this.#state;
    this.#set({
      drill: drill.view,
      saving: keep(this.#state.saving, saving),
      ...(stage === "end" && { end: keep(end, { ...drill.end, again: sameChips(end.again, drill.end.again) }) }),
    });
  }

  #set(changes: Partial<PracticeState>): void {
    const next = keep(this.#state, { ...this.#state, ...changes });
    if (next === this.#state) return;
    this.#state = next;
    for (const listener of [...this.#listeners]) listener();
  }
}

const sameChips = (old: readonly PairChip[], now: readonly PairChip[]) =>
  old.length === now.length && old.every((each, i) => each === now[i]) ? old : now;

/** A damaged or missing lettering is read as the usual one, so this always works. */
export function letteringOf({ settings }: SettingsRead): Lettering {
  const result = readLettering(settings.lettering);
  const usual = readLettering(DEFAULT_SAVED.lettering);
  if (result.ok) return result.lettering;
  if (usual.ok) return usual.lettering;
  throw new Error("The usual letters are not usable.");
}
