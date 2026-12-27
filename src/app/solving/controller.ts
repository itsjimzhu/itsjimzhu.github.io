/** Timed solves behind their screen: joins src/solves/ to the cube, the solver and the saved data. */
import type { Hold } from "../../algs/hold";
import type { Lettering } from "../../algs/lettering";
import { turnAsHeld } from "../../algs/view";
import { invertMove, type OuterMove, type QuarterTurn } from "../../cube/moves";
import { applyMoves, toFacelets, type CubeState, type KPuzzle } from "../../cube/state";
import type { Tracking } from "../../device/tracker";
import { reviewTake, toSave, type Offer } from "../../learn/review";
import { suggestNotation } from "../../learn/suggest";
import type { SolvePart } from "../../solves/pairs";
import { reviewSolve, type Review } from "../../solves/review";
import { makeScramble, randomTarget } from "../../solves/scramble";
import { createSolve, step, type Solve, type SolveInput } from "../../solves/solve";
import { addAlgorithm, listAlgorithms } from "../../storage/algorithms";
import { firstUse } from "../../storage/builtIn";
import { StorageError, askToKeepData } from "../../storage/database";
import { addSolve, hasHistory } from "../../storage/history";
import { DEFAULT_SETTINGS, readSettings, saveSettings } from "../../storage/settings";
import { SOLVE_KINDS, type SavedSolve, type Settings } from "../../storage/types";
import type { CubeNews, Following, SmartCubeLab } from "../lab";
import { letteringOf, openQuestions } from "../practice/controller";
import { recall, remember } from "../remembered";
import { isRunning, type Answers, type NewAlgorithm, type ResultView, type SolveKind, type SolvingActions, type SolvingController, type SolvingState } from "../solvingTypes";

export const KIND_KEY = "smart-cube-trainer:solve";
/** How often to ask the cube to confirm the last turns before giving up on them. */
const ASK_TIMES = 3;

export interface SolvingOptions {
  db: IDBDatabase;
  cube: KPuzzle;
  lab: SmartCubeLab;
  /** The clock of the cube's events, `performance.now()`. */
  now: () => number;
  wallClock: () => Date;
  app: { version: string; commit: string | null };
}

/** One scramble with its solve. */
interface Run {
  solve: Solve;
  startedAt: string;
  simulated: boolean;
  result: ResultView | null;
  parts: SolvePart[];
  /** The new algorithms, by the place of their pair in the result. */
  offers: Map<number, Offer>;
}

export class Solving implements SolvingController {
  readonly actions: SolvingActions;
  #options: SolvingOptions;
  #listeners = new Set<() => void>();
  #following: Following;
  #tracking: Tracking | null;
  #saved: { settings: Settings; lettering: Lettering } | null = null;
  #run: Run | null = null;
  /** Ended, and the cube has not confirmed their last turns yet. He may be scrambling again. */
  #ending = new Set<Run>();
  #closed = false;
  #state: SolvingState;

  constructor(options: SolvingOptions) {
    this.#options = options;
    this.#following = options.lab.followCube((news) => this.#hear(news));
    this.#tracking = this.#following.tracking;
    this.#state = {
      phase: "waiting", kind: recall(KIND_KEY, SOLVE_KINDS, "edges"), hold: null, holdChosen: false, askLetters: false, askBuffers: false, lettering: DEFAULT_SETTINGS.lettering, turns: [], at: 0, next: null, isFix: false,
      startedMs: null, result: null, problem: null,
    };
    this.actions = {
      setKind: (kind) => {
        if (isRunning(this.#state) || kind === this.#state.kind) return;
        remember(KIND_KEY, kind);
        this.#begin(kind);
      },
      press: () => {
        const { phase, kind } = this.#state;
        if (phase === "ended") this.#begin(kind);
        if (phase === "ready") this.#startMemo();
      },
      saveHold: (hold, answers) => this.#saveHold(hold, answers),
      giveUp: () => {
        if (isRunning(this.#state)) this.#input(this.#run!, { type: "give-up", nowMs: options.now() });
      },
      saveNew: (index) => void this.#saveNew(this.#run!, index),
    };
    void this.#open();
  }

  getState = (): SolvingState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** The page is gone. A solve that only waits for the cube to confirm it is still saved. */
  close(): void {
    this.actions.giveUp();
    this.#closed = true;
    this.#listeners.clear();
    this.#letGo();
  }

  #letGo(): void {
    if (this.#closed && this.#ending.size === 0) this.#following.stop();
  }

  async #open(): Promise<void> {
    try {
      const [read, used] = await Promise.all([readSettings(this.#options.db), hasHistory(this.#options.db)]);
      if (this.#closed) return;
      this.#saved = { settings: read.settings, lettering: letteringOf(read) };
      this.#set({ holdChosen: read.saved.includes("hold"), ...openQuestions(read, used), lettering: read.settings.lettering });
      this.#begin(this.#state.kind);
    } catch (error) {
      this.#set({ problem: wordsFor(error) });
    }
  }

  /** Only what is shown changes: the scramble and the cube are by colour. */
  async #saveHold(hold: Hold, answers: Answers = {}): Promise<void> {
    if (isRunning(this.#state) || !this.#saved) return;
    try {
      const result = await saveSettings(this.#options.db, { hold, ...answers }, this.#saved.settings);
      if (!result.ok) return this.#set({ problem: result.message });
      this.#saved = { settings: result.value, lettering: letteringOf({ settings: result.value }) };
      this.#set({ holdChosen: true, askLetters: this.#state.askLetters && !answers.lettering, askBuffers: this.#state.askBuffers && !answers.edgeBuffer, lettering: result.value.lettering, problem: null });
      this.#show();
    } catch (error) {
      this.#set({ problem: `The solving orientation is not saved. ${wordsFor(error)}` });
    }
  }

  #begin(kind: SolveKind): void {
    if (!this.#saved) return this.#set({ kind });
    const { cube } = this.#options;
    const solve = createSolve({ cube, kind, target: randomTarget(cube, kind), tracking: this.#tracking });
    const run: Run = { solve, startedAt: "", simulated: false, result: null, parts: [], offers: new Map() };
    this.#run = run;
    this.#set({ problem: null });
    this.#show();
    if (solve.scrambleFrom) void this.#scramble(run, solve.scrambleFrom);
  }

  #startMemo(): void {
    const { now, wallClock, lab } = this.#options;
    const run = this.#run!;
    run.startedAt = wallClock().toISOString();
    run.simulated = lab.getState().connection.kind === "simulated";
    this.#input(run, { type: "start-memo", nowMs: now() });
    // The turns can only be trusted from a state that the cube has confirmed.
    void lab.confirmNow();
    void askToKeepData();
  }

  #hear(news: CubeNews): void {
    const nowMs = this.#options.now();
    if (news.type === "replaced") {
      this.actions.giveUp();
      this.#tracking = null;
      if (this.#state.phase !== "ended") this.#begin(this.#state.kind);
      return;
    }
    const { tracking } = news;
    this.#tracking = tracking;
    for (const run of new Set([...this.#ending, ...(this.#run ? [this.#run] : [])])) this.#input(run, { type: "cube", nowMs, tracking });
    if (news.type === "event" && news.event.type === "connection" && news.event.status === "disconnected") this.actions.giveUp();
  }

  #input(run: Run, input: SolveInput): void {
    const before = run.solve;
    run.solve = step(before, input);
    const { scrambleFrom, result } = run.solve;
    if (scrambleFrom && scrambleFrom !== before.scrambleFrom) void this.#scramble(run, scrambleFrom);
    if (result && !before.result) void this.#end(run);
    this.#show();
  }

  async #scramble(run: Run, from: CubeState): Promise<void> {
    try {
      const scramble = await makeScramble(this.#options.cube, from, run.solve.target);
      if (run === this.#run && !this.#closed) this.#input(run, { type: "scramble", scramble });
    } catch {
      if (run === this.#run) this.#set({ problem: "The scramble could not be made. Check your connection, then reload the page." });
    }
  }

  async #end(run: Run): Promise<void> {
    run.result = this.#resultOf(run);
    this.#ending.add(run);
    const isOpen = () => run.solve.result!.outcome !== "lost-track" && !run.solve.result!.confirmed;
    for (let i = 0; i < ASK_TIMES && isOpen(); i++) await this.#options.lab.confirmNow();
    if (isOpen()) {
      const none = { outcome: "lost-track", moves: [], moveMs: [], moveTiming: null, spanMs: null } as const;
      run.solve = { ...run.solve, phase: "given-up", result: { ...run.solve.result!, ...none, moves: [], moveMs: [] } };
      run.result = this.#resultOf(run);
      this.#show();
    }
    this.#ending.delete(run);
    this.#letGo();
    void this.#findNew(run);
    try {
      await addSolve(this.#options.db, this.#recordOf(run));
    } catch (error) {
      this.#set({ problem: `This solve is not saved. ${wordsFor(error)}` });
    }
  }

  #recordOf({ solve, startedAt, simulated }: Run): Omit<SavedSolve, "id"> {
    const { app } = this.#options;
    const { kind, scramble, target } = solve;
    const { outcome, memoMs, memoTiming, spanMs, moves, moveMs, moveTiming } = solve.result!;
    return {
      cube: simulated ? "simulated" : "bluetooth",
      startedAt,
      appVersion: app.version,
      appCommit: app.commit,
      kind,
      scramble: [...(scramble?.moves ?? [])],
      scrambleStart: toFacelets(scramble?.path[0] ?? target),
      startFacelets: toFacelets(target),
      outcome, memoMs, memoTiming, solveMs: spanMs,
      moves: moves.map(({ move }) => move),
      moveMs, moveTiming,
      settings: this.#saved!.settings,
    };
  }

  #resultOf(run: Run): ResultView {
    const { kind, target, result } = run.solve;
    const { outcome, memoMs, spanMs, moves, moveMs } = result!;
    const { settings, lettering } = this.#saved!;
    const review = reviewSolve(this.#options.cube, kind, { start: target, turns: moves.map(({ move }) => move), moveMs }, { ...settings, lettering });
    run.parts = review.parts;
    return { outcome, memoMs: hundredths(memoMs), solveMs: hundredths(spanMs), ...viewOf(review) };
  }

  /** Offers the algorithms that he has not saved for their pair, each with a notation. */
  async #findNew(run: Run): Promise<void> {
    const { db, cube } = this.#options;
    const { target, result } = run.solve;
    const { settings } = this.#saved!;
    try {
      // Before he saves one, because the built-in ones only go into an empty list.
      await firstUse(db);
      const saved = await listAlgorithms(db);
      const turns = result!.moves.map(({ move }) => move);
      run.parts.forEach(({ home, from, to }, index) => {
        const isUndone = turns.slice(from + 1, to).some((turn, i) => turn === invertMove(turns[from + i]));
        if (home === 0 || isUndone) return;
        const start = applyMoves(target, turns.slice(0, from));
        const take = { moves: result!.moves.slice(from, to), start, end: applyMoves(start, turns.slice(from, to)), hold: settings.hold };
        const { offer } = reviewTake(cube, take, settings, saved);
        if (!offer || offer.sameTurns.length > 0) return;
        run.offers.set(index, offer);
        this.#setNew(run, index, { text: null, status: "new" });
      });
      for (const [index, offer] of run.offers) {
        if (this.#closed || run !== this.#run) return;
        const found = await suggestNotation(cube, offer);
        const [best] = found!.list;
        // Plain turns mean that it is no commutator, so it is hardly one algorithm.
        this.#setNew(run, index, best.source === "turns" ? null : { text: best.text, status: "new" });
      }
    } catch (error) {
      if (run === this.#run) this.#set({ problem: wordsFor(error) });
    }
  }

  #setNew(run: Run, index: number, fresh: NewAlgorithm | null): void {
    run.result = { ...run.result!, pairs: run.result!.pairs.map((pair, i) => (i === index ? { ...pair, fresh } : pair)) };
    this.#show();
  }

  async #saveNew(run: Run, index: number): Promise<void> {
    const { db, cube } = this.#options;
    const fresh = run.result?.pairs[index].fresh;
    if (!fresh?.text || fresh.status !== "new") return;
    this.#set({ problem: null });
    this.#setNew(run, index, { ...fresh, status: "saving" });
    let problem: string | null = null;
    try {
      const added = await addAlgorithm(db, cube, toSave(cube, run.offers.get(index)!, fresh.text));
      if (!added.ok) problem = added.message;
    } catch (error) {
      problem = wordsFor(error);
    }
    this.#setNew(run, index, { ...fresh, status: problem ? "new" : "saved" });
    if (problem) this.#set({ problem: `This algorithm is not saved. ${problem}` });
  }

  #show(): void {
    if (!this.#run) return;
    const { solve, result } = this.#run;
    const { phase, kind, scramble, place, memoStartedMs } = solve;
    const { hold } = this.#saved!.settings;
    const isSynced = solve.tracking?.status === "synced";
    let shown: SolvingState["phase"] = "waiting";
    if (result) shown = "ended";
    else if (phase === "memo" || phase === "solving") shown = phase;
    else if (phase === "ready" && isSynced) shown = "ready";
    else if (phase === "scrambling" && isSynced && place) shown = "scrambling";
    this.#set({
      phase: shown, kind, hold, result,
      turns: scramble?.moves.map((move) => moveAsHeld(move, hold)) ?? [],
      at: place?.at ?? scramble?.moves.length ?? 0,
      next: place?.next ? moveAsHeld(place.next, hold) : null,
      isFix: place?.isFix ?? false,
      startedMs: memoStartedMs,
    });
  }

  #set(changes: Partial<SolvingState>): void {
    this.#state = { ...this.#state, ...changes };
    for (const listener of [...this.#listeners]) listener();
  }
}

/** The review as the screens show it. New algorithms come later, and only right after a solve. */
export const viewOf = ({ parts, sentence }: Review): Pick<ResultView, "pairs" | "review"> => ({
  pairs: parts.map(({ letters, name, number, section, turningMs, gapMs }) => ({ letters, name, number, section, turningMs, gapMs, fresh: null })),
  review: sentence,
});

export const hundredths = (ms: number | null) => (ms === null ? null : Math.round(ms / 10) * 10);

export const moveAsHeld = (move: OuterMove, hold: Settings["hold"]): string =>
  move.endsWith("2") ? `${turnAsHeld(move[0] as QuarterTurn, hold)}2` : turnAsHeld(move as QuarterTurn, hold);

const wordsFor = (error: unknown) => (error instanceof StorageError ? error : new StorageError("failed")).message;
