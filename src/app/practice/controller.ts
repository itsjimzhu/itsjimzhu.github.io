/**
 * The practice page behind its screens: reads what is saved, remembers what he chose, and
 * runs one drill at a time. The drill itself is in drill.ts.
 */
import { readLettering, type Lettering } from "../../algs/lettering";
import type { KPuzzle } from "../../cube/state";
import type { Clock } from "../../device/simulated";
import { listAlgorithms, setMainAlgorithm } from "../../storage/algorithms";
import { BUILT_IN_BUFFERS, firstUse, type FirstUse } from "../../storage/builtIn";
import { StorageError } from "../../storage/database";
import { hasHistory, listAttempts, listSessions } from "../../storage/history";
import { DEFAULT_SETTINGS as DEFAULT_SAVED, readSettings, saveSettings, type SettingsRead } from "../../storage/settings";
import type { Algorithm } from "../../storage/types";
import { scheduleOf, type Schedule } from "../../training/schedule";
import { DEFAULT_SETTINGS, type TrainingSettings } from "../../training/settings";
import { learnedSince, sortingOf, todayOf, weakestOf, type Today } from "../../training/today";
import { dayAround } from "../day";
import type { SmartCubeLab } from "../lab";
import type { AfterView, Choice, DrillView, EndView, Hold, Options, PairChip, PracticeActions, PracticeController, PracticeState, Round, SavingView, SetupView } from "../practiceTypes";
import type { Answers } from "../solvingTypes";
import { Drill, keep, leavesTurned } from "./drill";
import { candidatesFor, pastOf, pick, type Candidate, type Past, type Picked } from "./pick";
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
  /** Whether he came for a speed drill with it. It starts by itself if a cube is connected. */
  speed?: boolean;
  /** The ids of two of its algorithms, if that drill compares them. */
  compare?: readonly string[] | null;
  /** Whether to put in the built-in algorithms if nothing was ever saved. Off in most tests. */
  builtIn: boolean;
}

const NO_DRILL: DrillView = {
  phase: "waiting", pausedIdle: false, trouble: null, prompt: null, didOther: false, retry: null, queued: false, notConfirming: false, feedback: null,
  right: 0, done: 0, round: "free", left: null, hold: DEFAULT_SAVED.hold, otherHold: null, speed: null,
};
const NO_END: EndView = {
  done: 0, right: 0, recovered: 0, turnedBefore: 0, hinted: 0, skipped: 0, notCounted: 0, recallMs: null, executionMs: null, recallAverageMs: null, executionAverageMs: null, onePair: false, again: [], settling: false,
  round: "free", stopped: false, asked: 0, known: 0, after: null, speed: null,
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
  /** Something was solved or practised here before. */
  #used = false;
  #algorithms: readonly Algorithm[] = [];
  #firstUse: FirstUse = { putIn: 0, problem: null };
  /** Null until it is read. */
  #past: Map<string, Past> | null = null;
  /** Null until it is read, and from the start of a round until that is saved. */
  #schedule: Schedule | null = null;
  #after: AfterView | null = null;
  /** The last drill whose attempts are all in the schedule. */
  #counted: Drill | null = null;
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
      status: "loading", trouble: null, stage: "setup", setup: this.#setup(false), drill: NO_DRILL, end: NO_END, saving: ALL_SAVED, problem: null, mainId: null,
    };
    this.actions = {
      refresh: () => void this.#refresh(),
      setKind: (kind) => this.#choose({ kind }),
      setWhich: (which) => this.#choose({ which }),
      setSize: (size) => this.#choose({ size }),
      setMinutes: (minutes) => this.#choose({ minutes }),
      toggleLetter: (sticker) => this.#toggle("letters", sticker),
      togglePair: (name) => this.#toggle("picked", name),
      clearPicked: () => this.#choose({ picked: { ...this.#remembered.choice.picked, [this.#remembered.choice.kind]: [] } }),
      chooseOwn: () => this.#choose({}),
      setOptions: (changes) => this.#remember({ options: { ...this.#remembered.options, ...changes } }),
      changeHold: (open) => void (this.#changingHold || this.#set({ setup: this.#setup(open), problem: null })),
      saveHold: (hold, answers) => void this.#saveHold(hold, answers),
      start: () => {
        // Not while a hold is being chosen: he may think that it is used already.
        const { changingHold, speed } = this.#state.setup;
        if (!changingHold) this.#start(this.#pick().chosen, speed ? "speed" : this.#choice().which === "today" ? "today" : "free");
      },
      startSorting: () => {
        if (!this.#state.setup.changingHold) this.#start(this.#sorting()?.chosen ?? [], "sort");
      },
      startWeakest: () => {
        if (!this.#state.setup.changingHold) this.#start(this.#pick({ ...this.#choice(), which: "weakest" }).chosen);
      },
      goOn: () => {
        const next = this.#after?.next;
        if (!next) return;
        this.#choose({ kind: next.kind });
        this.#start(roundOf(this.#today(next.kind)), "today");
      },
      practiseAgain: (which) => {
        const { again } = this.#state.end;
        // Chosen again, because another algorithm may be the main one by now.
        if (this.#drill?.round === "speed") return this.#start(this.#pick().chosen, "speed");
        const cases = this.#drill?.cases ?? [];
        this.#start(which === "same" ? cases : cases.filter((each) => again.some((missed) => missed.case === each.case)));
      },
      makeMain: (id) => void this.#makeMain(id),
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
      saveAgain: () => this.#drills().forEach((drill) => void drill.saveAgain()),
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

  /** The page is gone. Attempts that only wait for the cube to confirm them are still saved. */
  close(): void {
    this.#closed = true;
    this.#reading = null;
    this.#listeners.clear();
    this.#drill?.finish();
  }

  // Reading

  async #refresh(): Promise<void> {
    const { db, cube, wallClock, builtIn } = this.#options;
    const reading = (this.#reading = {});
    try {
      const [read, used] = await Promise.all([readSettings(db), hasHistory(db)]);
      // Which ones are put in depends on his buffers.
      const first = builtIn && !openQuestions(read, used).askBuffers ? await firstUse(db) : this.#firstUse;
      if (reading !== this.#reading) return;
      this.#firstUse = first;
      const algorithms = await listAlgorithms(db);
      if (reading !== this.#reading) return;
      this.#read = read;
      this.#used = used;
      this.#algorithms = algorithms;
      this.#lettering = letteringOf(read);
      this.#findCandidates();
      const isFirst = this.#state.status === "loading";
      this.#set({ status: "ready", trouble: null, setup: this.#setup() });
      // Otherwise he taps Start, because the browser only lets a tap connect one.
      const { speed, holdChosen, askLetters, askBuffers } = this.#state.setup;
      if (isFirst && speed && holdChosen && !askLetters && !askBuffers && this.#options.lab.getState().connection.status === "connected") this.actions.start();
      // Not worth waiting for: it can be long. What was just done has to be in it.
      await Promise.all(this.#drills().map((drill) => drill.saveAgain()));
      const [sessions, attempts] = await Promise.all([listSessions(db), listAttempts(db)]);
      if (reading !== this.#reading) return;
      this.#past = pastOf(sessions, attempts);
      this.#schedule = scheduleOf(cube, sessions, attempts, { algorithms, nowMs: wallClock().getTime() });
      if (this.#drill?.isSettled) this.#after = this.#afterRound(this.#drill);
      this.#set({ setup: this.#setup() });
      this.#follow();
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

  /** He came for a speed drill, and has not chosen anything else since. */
  #isSpeed(kind: Choice["kind"]): boolean {
    return this.#options.speed === true && this.#onlyIn(kind) !== null;
  }

  /** The two to compare, or null if he came for something else or one of them is gone. */
  #compared(): Algorithm[] | null {
    const two = (this.#options.compare ?? []).flatMap((id) => this.#algorithms.find((each) => each.id === id && each.case === this.#only) ?? []);
    return two.length === 2 ? two : null;
  }

  #pick(choice = this.#choice()): Picked {
    if (choice.which === "today") {
      const chosen = roundOf(this.#today(choice.kind));
      return { chosen, matching: chosen.length };
    }
    // A speed drill is one pair. With two it would count in the schedule.
    const besideInverse = this.#remembered.options.besideInverse && !this.#isSpeed(choice.kind);
    return pick(this.#candidates[choice.kind], this.#past ?? new Map(), choice, besideInverse, this.#weakest(choice.kind));
  }

  #today(kind: Choice["kind"]): Today<Candidate> | null {
    const schedule = this.#schedule;
    if (!schedule) return null;
    const now = this.#options.wallClock();
    const { startMs, endMs } = dayAround(now);
    const { minutes } = this.#remembered.choice;
    return todayOf({ schedule, pairs: this.#candidates[kind], minutes, nowMs: now.getTime(), endOfDayMs: endMs, newToday: learnedSince(schedule, startMs) });
  }

  #sorting() {
    const { kind, minutes } = this.#choice();
    return this.#schedule && sortingOf({ schedule: this.#schedule, pairs: this.#candidates[kind], minutes });
  }

  #weakest(kind: Choice["kind"]): Candidate[] {
    return this.#schedule ? weakestOf({ schedule: this.#schedule, pairs: this.#candidates[kind], nowMs: this.#options.wallClock().getTime() }) : [];
  }

  /** What is left for today and tomorrow, for the end screen. */
  #afterRound(drill: Drill): AfterView {
    const { kind } = this.#choice();
    const kinds = kind === "corner" ? (["corner", "edge"] as const) : (["edge", "corner"] as const);
    const lists = kinds.map((each) => ({ kind: each, today: this.#today(each)! }));
    // New ones alone are no reason to go on, unless he stopped before he had learned them.
    const next = lists.find(({ kind: each, today }) => today.due.length > 0 || (each === kind && !drill.isOver && today.fresh.length > 0));
    return {
      tomorrow: lists.reduce((sum, { today }) => sum + today.due.length + today.dueLeft + today.ahead[0], 0),
      next: next ? { kind: next.kind, count: roundOf(next.today).length } : null,
      unsorted: this.#sorting()!.left,
    };
  }

  #setup(changingHold = this.#state.setup.changingHold): SetupView {
    const { options } = this.#remembered;
    const choice = this.#choice();
    const pairs = this.#candidates[choice.kind];
    const { chosen, matching } = this.#pick();
    const lists = { corner: this.#today("corner"), edge: this.#today("edge") };
    const today = lists[choice.kind];
    const nextDay = today ? today.ahead.findIndex((each) => each > 0) : -1;
    const dueOf = (list: Today<Candidate> | null) => (list ? list.due.length + list.dueLeft : 0);
    const sorting = this.#sorting();
    const past = this.#past;
    const count = (is: (past: Past) => boolean) => past && pairs.filter((each) => past.has(each.case) && is(past.get(each.case)!)).length;
    const legal = choice.kind === "corner" ? 378 : 440;
    return {
      choice,
      today: today && {
        review: today.due.length,
        fresh: today.fresh.length,
        reviewLeft: today.dueLeft,
        estimateMs: today.estimateMs,
        next: nextDay < 0 ? null : { count: today.ahead[nextDay], inDays: nextDay + 1 },
      },
      due: { corner: dueOf(lists.corner), edge: dueOf(lists.edge) },
      sorting: { left: sorting?.left ?? 0, now: sorting?.chosen.length ?? 0 },
      learned: this.#weakest(choice.kind).length,
      options,
      pairs,
      without: legal - pairs.length,
      firsts: [...new Map(pairs.map(({ first, firstLetter }) => [first, { sticker: first, letter: firstLetter }])).values()],
      missed: count(({ misses }) => misses > 0),
      timed: count(({ timeMs }) => timeMs !== null),
      chosen,
      only: this.#onlyIn(choice.kind),
      speed: this.#isSpeed(choice.kind),
      compare: this.#compared() !== null,
      matching,
      fresh: past ? chosen.filter((each) => !past.get(each.case)?.everRight).length : 0,
      turned: chosen.filter((each) => this.#isTurned(each)).map(({ letters }) => letters),
      hold: this.#read.settings.hold,
      holdChosen: this.#read.saved.includes("hold"),
      ...openQuestions(this.#read, this.#used),
      lettering: this.#read.settings.lettering,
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
  async #storeHold(hold: Hold, answers: Answers = {}): Promise<string | null> {
    this.#changingHold = true;
    try {
      const result = await saveSettings(this.#options.db, { hold, ...answers }, this.#read.settings);
      if (!result.ok) return result.message;
      this.#read = { ...this.#read, settings: result.value, saved: [...new Set([...this.#read.saved, "hold" as const, ...(Object.keys(answers) as (keyof Answers)[])])] };
      return null;
    } catch (error) {
      return error instanceof StorageError ? error.message : new StorageError("failed").message;
    } finally {
      this.#changingHold = false;
    }
  }

  async #saveHold(hold: Hold, answers?: Answers): Promise<void> {
    if (this.#changingHold) return;
    const problem = await this.#storeHold(hold, answers);
    if (this.#closed) return;
    // After the first questions the pairs and letters are read first, so the questions stay until then.
    this.#set({ problem, ...(problem === null && !answers && { setup: this.#setup(false) }) });
    // Also after a refusal, to show what it is now.
    if (this.#state.stage === "setup") await this.#refresh();
  }

  async #makeMain(id: string): Promise<void> {
    this.#set({ problem: null });
    try {
      await setMainAlgorithm(this.#options.db, id);
    } catch (error) {
      if (!this.#closed) this.#set({ problem: error instanceof StorageError ? error.message : new StorageError("failed").message });
      return;
    }
    if (!this.#closed) await this.#refresh();
  }

  // Drilling

  /** Must run inside the click. */
  #connect(): void {
    const { lab } = this.#options;
    if (lab.getState().connection.status === "disconnected") lab.actions.connect();
  }

  #start(cases: readonly Candidate[], round: Round = "free"): void {
    if (cases.length === 0 || this.#state.stage === "drill" || this.#state.status !== "ready") return;
    const { askToKeepData } = this.#options;
    this.#connect();
    void askToKeepData();
    this.#begin(cases, round);
  }

  #begin(cases: readonly Candidate[], round: Round): void {
    const { db, cube, lab, clock, wallClock, app, seed } = this.#options;
    if (this.#drill) this.#older.push(this.#drill);
    this.#older = this.#older.filter((drill) => drill.end.settling || drill.saving.waiting > 0);
    this.#drill = null;
    const drill = new Drill({
      db, cube, lab, clock, wallClock, app, seed, cases, round,
      compare: round === "speed" ? this.#compared() : null,
      settings: this.#read.settings,
      training: this.#training(round),
      lettering: this.#lettering,
      hidden: this.#hidden,
      onChange: () => this.#follow(),
    });
    this.#drill = drill;
    this.#schedule = null;
    this.#after = null;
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
    if (drill.left.length === 0) return this.#set({ stage: "end" });
    this.#begin(drill.left, drill.round);
  }

  #training(round: Round): TrainingSettings {
    const { patience, timeLimitS, besideInverse } = this.#remembered.options;
    const judgeMs = PATIENCE_MS[patience];
    return {
      ...DEFAULT_SETTINGS,
      hold: this.#read.settings.hold,
      judgeMs,
      judgeRepeatedMs: Math.max(DEFAULT_SETTINGS.judgeRepeatedMs, judgeMs),
      timeLimitMs: timeLimitS === null || round === "speed" ? null : timeLimitS * 1000,
      // The same pair again at once. This is also how `isSpeedDrill` knows a saved one.
      avoidRecent: round === "speed" ? 0 : DEFAULT_SETTINGS.avoidRecent,
      // The other rounds keep a pair and its inverse apart, because the first gives the second away.
      besideInverse: round === "free" && besideInverse,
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
    const { end } = this.#state;
    const stage = this.#state.stage === "drill" && drill.isOver ? "end" : this.#state.stage;
    this.#set({
      stage,
      drill: drill.view,
      mainId: drill.round === "speed" ? (this.#algorithms.find((each) => each.isMain && each.case === drill.cases[0].case)?.id ?? null) : null,
      saving: keep(this.#state.saving, saving),
      ...(stage === "end" && { end: keep(end, { ...drill.end, again: sameChips(end.again, drill.end.again), after: this.#after }) }),
    });
    if (drill !== this.#counted && drill.isSettled) {
      this.#counted = drill;
      void this.#refresh();
    }
  }

  #set(changes: Partial<PracticeState>): void {
    const next = keep(this.#state, { ...this.#state, ...changes });
    if (next === this.#state) return;
    this.#state = next;
    for (const listener of [...this.#listeners]) listener();
  }
}

const roundOf = (today: Today<Candidate> | null): Candidate[] => (today ? [...today.due, ...today.fresh] : []);

const sameChips = (old: readonly PairChip[], now: readonly PairChip[]) =>
  old.length === now.length && old.every((each, i) => each === now[i]) ? old : now;

/** What the first questions still have to ask. Whoever solved or practised here before keeps what he has. */
export const openQuestions = ({ saved }: SettingsRead, used: boolean) => ({
  askLetters: !used && !saved.includes("lettering"),
  askBuffers: !used && !saved.includes("edgeBuffer") && !saved.includes("cornerBuffer"),
});

/** A damaged or missing lettering is read as the usual one, so this always works. */
export function letteringOf({ settings }: Pick<SettingsRead, "settings">): Lettering {
  const result = readLettering(settings.lettering);
  const usual = readLettering(DEFAULT_SAVED.lettering);
  if (result.ok) return result.lettering;
  if (usual.ok) return usual.lettering;
  throw new Error("The usual letters are not usable.");
}
