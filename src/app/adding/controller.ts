/**
 * The page for adding an algorithm, behind its screens. src/learn/ takes down the turns and
 * says what they do. This joins it to the cube and the saved data.
 *
 * - The regular checks of the cube are paused only while an attempt is going on. Every end of
 *   an attempt goes through `#input`, which lets them go on.
 * - A finished result is kept here, apart from `taking.ts`, so that losing or replacing the
 *   cube does not lose it.
 */
import { pairLetters, type Lettering } from "../../algs/lettering";
import type { Hold } from "../../algs/hold";
import { sticker } from "../../algs/stickers";
import type { QuarterTurn } from "../../cube/moves";
import type { KPuzzle } from "../../cube/state";
import type { Clock } from "../../device/simulated";
import type { Buffers } from "../../learn/doing";
import { checkNotation, reviewTake, toSave, type Offer } from "../../learn/review";
import { suggestNotation, writeTurns } from "../../learn/suggest";
import { createTaking, DEFAULT_TAKING, FAILURES, nextCallAt, step, viewOf, type Take, type Taking, type TakingInput } from "../../learn/taking";
import { heldTurns } from "../../learn/words";
import { addAlgorithm, byAge, listAlgorithms, setMainAlgorithm } from "../../storage/algorithms";
import { firstUse, type FirstUse } from "../../storage/builtIn";
import { pairOf } from "../../storage/cases";
import { StorageError } from "../../storage/database";
import { DEFAULT_SETTINGS, readSettings, saveSettings, type SettingsRead } from "../../storage/settings";
import type { Algorithm } from "../../storage/types";
import type {
  AddingActions, AddingController, AddingState, AddPair, Notation, NotationChoice, ResultView, SavedView, Stage, TurnsView, TypedCheck,
} from "../addingTypes";
import { hasLiveCube, type CubeNews, type Following, type PausedChecks, type SmartCubeLab } from "../lab";
import { letteringOf } from "../practice/controller";
import { algorithmText, keep } from "../practice/drill";

export interface AddingOptions {
  db: IDBDatabase;
  cube: KPuzzle;
  lab: SmartCubeLab;
  /** `now` must be the clock of the cube's events, `performance.now()`. */
  clock: Clock;
  /** The case he came for, if any. */
  wanted: string | null;
  /** Asks the browser not to throw the saved data away. */
  askToKeepData: () => Promise<boolean>;
  /** Whether to put in the built-in algorithms if nothing was ever saved. Off in most tests. */
  builtIn: boolean;
}

/** A finished take that does a pair, and what he chose for it. */
interface Result {
  readonly take: Take;
  readonly offer: Offer;
  /** Those in use when it was done. A change in another tab must not take the result away. */
  readonly buffers: Buffers;
  readonly notations: readonly Notation[] | null;
  readonly choice: NotationChoice;
  readonly typed: string;
  /** Null until he chooses. */
  readonly main: string | null;
  readonly turnedSince: boolean;
}

const READY: Stage = { name: "ready", waiting: false };
const CONNECTING: Stage = { name: "ready", waiting: true };
const REPLACED = "The cube was changed, so this attempt ended. Do the algorithm again.";
const REPEATED = "This notation is already saved for this pair, for other turns. Choose or type one for what you did now.";
const CHANGED = "The algorithms for this pair were changed in another tab, so nothing was saved. Look at them, then save again.";

const isActive = ({ phase }: Taking) => phase === "starting" || phase === "doing" || phase === "finishing";
const messageOf = (error: unknown) => (error instanceof StorageError ? error : new StorageError("failed")).message;

export class Adding implements AddingController {
  readonly actions: AddingActions;
  #options: AddingOptions;
  #listeners = new Set<() => void>();
  #read: SettingsRead = { settings: DEFAULT_SETTINGS, saved: [], damaged: [], problems: [] };
  #lettering: Lettering;
  #algorithms: readonly Algorithm[] = [];
  #firstUse: FirstUse = { putIn: 0, problem: null };
  #reading: object | null = null;
  #closed = false;
  #state: AddingState;

  #taking: Taking;
  #following: Following;
  /**
   * `ours` sends our requests. `ears` hears of every request when it is really sent, ours
   * too, because a pause is not told of its own.
   */
  #pauses: { ours: PausedChecks; ears: PausedChecks } | null = null;
  #timer: number | null = null;
  /** He tapped start, but the state of the cube is not known yet. */
  #waiting = false;
  /** When to stop waiting for that. Null while connecting, which has its own end. */
  #waitUntil: number | null = null;
  #note: "too-soon" | "late" | null = null;
  /** The turns shown last, to keep them when an attempt fails. */
  #turns: readonly QuarterTurn[] = [];
  #hold: Hold;
  #savingHold = false;
  #result: Result | null = null;
  #search: AbortController | null = null;

  constructor(options: AddingOptions) {
    this.#options = options;
    const { lab } = options;
    this.#lettering = letteringOf(this.#read);
    this.#hold = this.#read.settings.hold;
    this.#state = {
      status: "loading", trouble: null, stage: READY, hold: this.#hold, holdChosen: false, changingHold: false, wanted: null, question: null,
      saving: false, problem: null, builtIn: this.#firstUse,
    };
    this.#following = lab.followCube((news) => this.#onNews(news));
    this.#taking = createTaking({ tracking: this.#following.tracking, connected: hasLiveCube(lab.getState()) });
    this.actions = {
      refresh: () => {
        void this.#refresh();
        void this.#putInBuiltIn();
      },
      changeHold: (changingHold) => {
        // The attempt that waits for the cube would start with the old one.
        if (this.#savingHold || (changingHold && this.#waiting)) return;
        this.#set({ changingHold, problem: null });
      },
      saveHold: (hold) => void this.#saveHold(hold),
      start: () => {
        if (this.#state.saving) return;
        if (this.isUnsaved) this.#set({ question: "again" });
        else this.#start();
      },
      done: () => {
        if (this.#taking.phase !== "doing") return;
        this.#note = null;
        this.#input({ type: "done", nowMs: this.#now });
      },
      cancel: () => {
        if (this.#state.stage.name !== "doing" && !this.#waiting) return;
        this.#stopWaiting();
        this.#input({ type: "cancel", nowMs: this.#now });
        this.#set({ stage: READY });
      },
      keep: () => this.#set({ question: null }),
      loseAndStart: () => {
        if (this.#state.question === "again") this.#start();
      },
      // While it is being saved, it stays as he confirmed it.
      choose: (choice) => !this.#state.saving && this.#change({ choice }),
      type: (typed) => !this.#state.saving && this.#change({ typed, choice: "typed" }),
      chooseMain: (main) => !this.#state.saving && this.#change({ main }),
      save: () => void this.#save(),
    };
  }

  getState = (): AddingState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Whether leaving would lose a finished algorithm. */
  get isUnsaved(): boolean {
    return this.#result !== null && this.#result.offer.sameTurns.length === 0;
  }

  /** For the back gesture and Home. False if something was closed or has to be answered first. */
  mayLeave(): boolean {
    const { stage, changingHold, saving, question } = this.#state;
    if (saving) return false;
    if (question) this.actions.keep();
    else if (stage.name === "doing" || this.#waiting) this.actions.cancel();
    else if (changingHold) this.actions.changeHold(false);
    else if (this.isUnsaved) this.#set({ question: "leave" });
    else return true;
    return false;
  }

  /** The page is gone. A save that he confirmed is still finished. */
  close(): void {
    this.#closed = true;
    this.#reading = null;
    this.#listeners.clear();
    this.#search?.abort();
    this.#stopWaiting();
    this.#input({ type: "cancel", nowMs: this.#now });
    this.#following.stop();
  }

  get #now(): number {
    return this.#options.clock.now();
  }

  // Reading

  /**
   * Before he adds one, because they only go into an empty list. The page need not wait for
   * it. Once it is decided, asking again costs nothing, and after a failure it tries again.
   */
  async #putInBuiltIn(): Promise<void> {
    const { db, builtIn } = this.#options;
    if (!builtIn) return;
    const before = this.#firstUse;
    this.#firstUse = await firstUse(db);
    if (this.#closed) return;
    if (this.#firstUse.putIn && !before.putIn) await this.#refresh();
    else this.#set({ builtIn: this.#builtIn() });
  }

  /** What to say about it. Nothing about putting them in once they are gone again. */
  #builtIn(): FirstUse {
    const { putIn, problem } = this.#firstUse;
    return keep(this.#state.builtIn, { putIn: this.#algorithms.some(({ source }) => source === "built-in") ? putIn : 0, problem });
  }

  async #refresh(): Promise<void> {
    const { db } = this.#options;
    const reading = (this.#reading = {});
    try {
      const [read, algorithms] = await Promise.all([readSettings(db), listAlgorithms(db)]);
      if (reading !== this.#reading) return;
      this.#read = read;
      this.#algorithms = algorithms;
      this.#lettering = letteringOf(read);
      const first = this.#state.status !== "ready";
      this.#set({
        status: "ready",
        trouble: null,
        hold: read.settings.hold,
        holdChosen: read.saved.includes("hold"),
        builtIn: this.#builtIn(),
        wanted: first ? this.#asked() : this.#state.wanted && this.#pairView(this.#state.wanted.case),
      });
      if (this.#result) this.#review(this.#result.take);
    } catch (error) {
      if (reading !== this.#reading) return;
      // What is on the screen still works, and saving reads again.
      if (this.#state.status === "ready") return;
      this.#set({ status: "failed", trouble: messageOf(error) });
    }
  }

  /** Only a pair from a buffer in use can be recognised, so no other can be asked for. */
  #asked(): AddPair | null {
    const { wanted } = this.#options;
    const pair = wanted === null ? null : this.#pairView(wanted);
    const { cornerBuffer, edgeBuffer } = this.#read.settings;
    return pair && (pair.buffer === cornerBuffer || pair.buffer === edgeBuffer) ? pair : null;
  }

  #pairView(name: string): AddPair | null {
    const pair = pairOf(name);
    return pair && { ...pair, case: name, letters: pairLetters(this.#lettering, pair), kind: sticker(pair.buffer).kind };
  }

  async #saveHold(hold: Hold): Promise<void> {
    if (this.#savingHold) return;
    this.#savingHold = true;
    let problem: string | null = null;
    try {
      const result = await saveSettings(this.#options.db, { hold }, this.#read.settings);
      // Before he can start, because reading everything again takes a moment.
      if (result.ok) this.#read = { ...this.#read, settings: result.value };
      else problem = result.message;
    } catch (error) {
      problem = messageOf(error);
    }
    this.#savingHold = false;
    if (this.#closed) return;
    this.#set({ problem, ...(problem === null && { changingHold: false, hold, holdChosen: true }) });
    // Also after a refusal, to show what it is now.
    await this.#refresh();
  }

  // The cube

  /** Must run inside the click, because it may connect. */
  #start(): void {
    if (this.#state.status !== "ready" || this.#state.saving || this.#state.changingHold || this.#waiting) return;
    const { lab } = this.#options;
    this.#search?.abort();
    this.#result = null;
    this.#set({ question: null, problem: null });
    if (isActive(this.#taking)) return this.#attempt("again");
    this.#waiting = true;
    this.#goOnWaiting();
    if (this.#waiting && lab.getState().connection.status === "disconnected") lab.actions.connect();
  }

  /** Starts the attempt once the state of the cube is known. */
  #goOnWaiting(): void {
    if (!this.#waiting) return;
    if (!hasLiveCube(this.#options.lab.getState())) {
      this.#waitUntil = null;
      this.#setTimer();
      return this.#set({ stage: CONNECTING });
    }
    this.#waitUntil ??= this.#now + DEFAULT_TAKING.waitMs;
    // If it takes too long, the attempt says why it cannot start.
    if (this.#taking.tracking?.status === "synced" || this.#now >= this.#waitUntil) return this.#attempt("start");
    this.#setTimer();
    this.#set({ stage: { name: "doing", phase: "wait", hold: this.#read.settings.hold, turns: this.#turnsView([]), note: null } });
  }

  #stopWaiting(): void {
    this.#waiting = false;
    this.#waitUntil = null;
    this.#setTimer();
  }

  #attempt(type: "start" | "again"): void {
    this.#stopWaiting();
    this.#note = null;
    this.#turns = [];
    this.#hold = this.#read.settings.hold;
    let openRequests: number | null = null;
    if (!this.#pauses) {
      openRequests = 0;
      let counting = true;
      const { lab } = this.#options;
      const ours = lab.pauseChecks(() => {});
      const ears = lab.pauseChecks(() => {
        if (counting) openRequests!++;
        else this.#input({ type: "request-sent", nowMs: this.#now });
      });
      counting = false;
      this.#pauses = { ours, ears };
    }
    this.#input({ type, nowMs: this.#now, hold: this.#hold, openRequests, discard: true });
  }

  #onNews(news: CubeNews): void {
    const nowMs = this.#now;
    switch (news.type) {
      case "event": {
        const { event, tracking } = news;
        this.#input({ type: "cube", nowMs, event, tracking });
        if (this.#waiting && event.type === "connection" && event.status === "disconnected") {
          this.#stopWaiting();
          this.#set({ stage: READY });
        }
        break;
      }
      case "slept":
        this.#input({ type: "slept", nowMs, tracking: news.tracking });
        break;
      case "replaced": {
        const wasActive = isActive(this.#taking);
        this.#input({ type: "cancel", nowMs });
        this.#taking = createTaking({ tracking: null });
        if (wasActive) this.#set({ stage: { name: "failed", message: REPLACED, turns: this.#turnsView(this.#turns), hopeless: false } });
      }
    }
    this.#goOnWaiting();
  }

  /** The one way into `taking.ts`. */
  #input(input: TakingInput): void {
    const before = this.#taking;
    const { taking, outputs } = step(before, input);
    // First, because a request can be reported before `request` returns.
    this.#taking = taking;
    for (const _ of outputs) this.#pauses?.ours.request();
    if (this.#pauses && !isActive(this.#taking)) {
      const { ours, ears } = this.#pauses;
      this.#pauses = null;
      ears.resume();
      ours.resume();
    }
    this.#setTimer();
    if (!this.#closed) this.#show(before);
  }

  #setTimer(): void {
    const { clock } = this.#options;
    if (this.#timer !== null) clock.clearTimeout(this.#timer);
    this.#timer = null;
    const at = this.#waiting ? this.#waitUntil : nextCallAt(this.#taking);
    if (at === null) return;
    this.#timer = clock.setTimeout(() => {
      this.#timer = null;
      if (this.#waiting) this.#goOnWaiting();
      else this.#input({ type: "tick", nowMs: this.#now });
    }, at - this.#now);
  }

  /** Puts what `taking.ts` now says on the screen. */
  #show(before: Taking): void {
    const { phase, failure, turns, tooSoon, take, turnedSince } = viewOf(this.#taking);
    switch (phase) {
      case "off":
        // Whoever cancelled says what is next.
        return;
      case "starting":
      case "doing":
      case "finishing": {
        if (before.phase === "finishing" && phase === "doing") this.#note = tooSoon ? "too-soon" : "late";
        if (this.#note === "too-soon" && !tooSoon) this.#note = null;
        this.#turns = turns;
        const shown = ({ starting: "wait", doing: "go", finishing: "check" } as const)[phase];
        return this.#set({ stage: { name: "doing", phase: shown, hold: this.#hold, turns: this.#turnsView(turns), note: this.#note } });
      }
      case "failed":
        if (before.phase === "failed") return;
        return this.#set({
          stage: {
            name: "failed",
            message: failure?.message ?? FAILURES["turns-missing"],
            turns: this.#turnsView(this.#turns),
            hopeless: failure?.reason === "no-serials",
          },
        });
      case "taken":
        if (take !== before.take) return this.#review(take!);
        return this.#sawTurn(turnedSince);
    }
  }

  #sawTurn(turnedSince: boolean): void {
    const { stage } = this.#state;
    if (this.#result) this.#change({ turnedSince });
    else if (stage.name === "other") this.#set({ stage: { ...stage, turnedSince } });
  }

  #turnsView(turns: readonly QuarterTurn[], hold = this.#hold): TurnsView {
    return { text: writeTurns(heldTurns(turns, hold)), count: turns.length };
  }

  // The result

  /** Also called again when the saved algorithms may have changed. */
  #review(take: Take): void {
    const { cube } = this.#options;
    const old = this.#result?.take === take ? this.#result : null;
    const { cornerBuffer, edgeBuffer } = old?.buffers ?? this.#read.settings;
    const buffers = { cornerBuffer, edgeBuffer };
    const { does, offer } = reviewTake(cube, take, buffers, this.#algorithms);
    if (does.kind === "pair") {
      const fresh = { notations: null, choice: 0, typed: "", main: null, turnedSince: viewOf(this.#taking).turnedSince } as const;
      this.#result = { ...fresh, ...old, take, buffers, offer: offer! };
      this.#showResult();
      if (this.#result.notations === null) void this.#suggest(offer!);
      return;
    }
    const { hold, moves } = take;
    const turns = this.#turnsView(moves.map(({ move }) => move), hold);
    const stage: Stage = { name: "other", does, hold, turns, buffers: { corner: cornerBuffer, edge: edgeBuffer }, turnedSince: viewOf(this.#taking).turnedSince };
    this.#set({ stage });
  }

  async #suggest(offer: Offer): Promise<void> {
    if (this.#closed || offer.sameTurns.length > 0 || (this.#search && !this.#search.signal.aborted)) return;
    const search = (this.#search = new AbortController());
    let notations: readonly Notation[] = [];
    try {
      const found = await suggestNotation(this.#options.cube, offer, { signal: search.signal });
      if (found) notations = found.list.map(({ text, wide, endsTurned }) => ({ text, wide, endsTurned }));
    } catch (error) {
      // He can still type one, or save the turns alone.
      console.error(error);
    }
    if (search.signal.aborted) return;
    this.#search = null;
    this.#change({ notations });
  }

  #change(changes: Partial<Pick<Result, "notations" | "choice" | "typed" | "main" | "turnedSince">>): void {
    if (!this.#result) return;
    this.#result = { ...this.#result, ...changes };
    this.#showResult();
  }

  #savedView = (algorithm: Algorithm): SavedView => {
    const { text, isTurns } = algorithmText(algorithm) ?? { text: "", isTurns: true };
    return { id: algorithm.id, text, isTurns, isMain: algorithm.isMain };
  };

  #othersOf(offer: Offer): Algorithm[] {
    return this.#algorithms
      .filter((each) => each.case === offer.case)
      .sort((a, b) => Number(b.isMain) - Number(a.isMain) || byAge(a, b));
  }

  /** The notation to save: text, null for the turns alone, or undefined if there is none yet. */
  #chosenText({ choice, typed, notations }: Result, check: TypedCheck | null): string | null | undefined {
    if (choice === "typed" && check) return check.ok ? typed : undefined;
    if (notations === null) return undefined;
    // With nothing typed, the best suggestion counts.
    return notations[choice === "typed" ? 0 : choice]?.text ?? null;
  }

  #checkTyped({ typed, offer }: Result): TypedCheck | null {
    if (typed.trim() === "") return null;
    const check = checkNotation(this.#options.cube, typed, offer.performed);
    if (!check.ok) return { ok: false, message: check.message };
    if (this.#algorithms.some((each) => each.case === offer.case && each.text === check.text)) return { ok: false, message: REPEATED };
    return { ok: true, asPerformed: check.asPerformed, endsTurned: check.endsTurned };
  }

  #showResult(): void {
    const result = this.#result!;
    const { offer, take, notations, choice, typed, turnedSince } = result;
    const { wanted } = this.#state;
    const others = this.#othersOf(offer);
    const check = this.#checkTyped(result);
    const { pair } = offer;
    let asked: ResultView["asked"] = null;
    if (wanted) {
      const isInverse = wanted.buffer === pair.buffer && wanted.first === pair.second && wanted.second === pair.first;
      asked = wanted.case === offer.case ? "this" : isInverse ? "inverse" : "other";
    }
    const [same] = offer.sameTurns;
    this.#set({
      stage: {
        name: "result",
        result: {
          pair: this.#pairView(offer.case)!,
          hold: take.hold,
          turns: this.#turnsView(offer.faceTurns, take.hold),
          cancelling: offer.cancelling,
          turnedSince,
          asked,
          same: same ? this.#savedView(others.find(({ id }) => id === same.id)!) : null,
          others: others.map(this.#savedView),
          main: this.#mainOf(result, others),
          notations,
          choice: choice === "typed" && !check ? 0 : choice,
          typed,
          check,
          canSave: !same && this.#chosenText(result, check) !== undefined,
        },
      },
    });
  }

  /** What he chose, if that is still there. Otherwise the main one stays, and the first one becomes it. */
  #mainOf({ main }: Result, others: readonly Algorithm[]): string {
    if (main === "new" || others.some(({ id }) => id === main)) return main!;
    return others.find(({ isMain }) => isMain)?.id ?? "new";
  }

  async #save(): Promise<void> {
    const { stage, saving, question } = this.#state;
    if (stage.name !== "result" || !stage.result.canSave || saving || question) return;
    const { db, askToKeepData } = this.#options;
    const seen = stage.result;
    this.#set({ saving: true, problem: null });
    let problem: string | null = null;
    try {
      const now = await listAlgorithms(db, seen.pair.case);
      this.#algorithms = [...this.#algorithms.filter((each) => each.case !== seen.pair.case), ...now];
      this.#review(this.#result!.take);
      const result = this.#result!;
      const others = this.#othersOf(result.offer).map(this.#savedView);
      const text = this.#chosenText(result, this.#checkTyped(result));
      // If this one was saved in another tab meanwhile, the screen says so now.
      if (result.offer.sameTurns.length > 0) problem = null;
      else if (JSON.stringify(others) !== JSON.stringify(seen.others) || text === undefined) problem = CHANGED;
      else problem = await this.#add(result.offer, text, seen);
      if (problem === null) void askToKeepData().catch(() => {});
    } catch (error) {
      problem = messageOf(error);
    }
    if (this.#closed) return;
    this.#set({ saving: false, problem });
    if (problem === null) void this.#refresh();
  }

  /** Gives what went wrong, or null once it is saved. */
  async #add(offer: Offer, text: string | null, { pair, main }: ResultView): Promise<string | null> {
    const { db, cube } = this.#options;
    const added = await addAlgorithm(db, cube, toSave(cube, offer, text));
    if (!added.ok) return added.message;
    const { value, endsTurned } = added;
    let isMain = value.isMain;
    let mainFailed = false;
    const chosen = main === "new" ? value.id : main;
    // The first one for a pair is its main one by itself.
    if (isMain !== (main === "new")) {
      try {
        await setMainAlgorithm(db, chosen);
        isMain = main === "new";
      } catch {
        mainFailed = true;
      }
    }
    this.#search?.abort();
    this.#result = null;
    const { wanted } = this.#state;
    const shown = algorithmText(value)!;
    if (!this.#closed) {
      const saved: Stage = { name: "saved", pair, text: shown.text, isTurns: shown.isTurns, isMain, endsTurned, mainFailed };
      this.#set({ stage: saved, wanted: wanted?.case === pair.case ? null : wanted });
    }
    return null;
  }

  #set(changes: Partial<AddingState>): void {
    if (this.#closed) return;
    const next = { ...this.#state, ...changes };
    if (changes.stage && changes.stage.name === "doing" && this.#state.stage.name === "doing") {
      next.stage = keep(this.#state.stage, { ...changes.stage, turns: keep(this.#state.stage.turns, changes.stage.turns) });
    }
    if (keep(this.#state, next) === this.#state) return;
    this.#state = next;
    for (const listener of [...this.#listeners]) listener();
  }
}
