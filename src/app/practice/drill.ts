/**
 * One round of practice: drives the trainer in src/training/session.ts with the cube, says
 * what happened, and hands every settled attempt to be saved.
 *
 * It holds the trainer by itself while nothing can be judged, because the page is hidden or
 * the cube gives no answer, and lets it go on once the cube has said where it is. A lost
 * connection needs no holding: the trainer waits for the cube's state after it anyway.
 */
import { algOutcome } from "../../algs/effect";
import type { Hold } from "../../algs/hold";
import { pairLetters, type Lettering } from "../../algs/lettering";
import { parseAlg } from "../../algs/notation";
import { turnAsHeld } from "../../algs/view";
import { applyMoves, parseFacelets, type KPuzzle } from "../../cube/state";
import type { Clock } from "../../device/simulated";
import { pairOf } from "../../storage/cases";
import type { Algorithm, InvalidReason, Settings } from "../../storage/types";
import { inverseCase, pairOfCase } from "../../training/cases";
import { seededRandom } from "../../training/choose";
import { holdsFor, likelyHold, MISFITS, type Misfit } from "../../training/holds";
import {
  createSession, nextCallAt, step, viewOf,
  type AttemptRecord, type Ended, type Once, type PromptAction, type Session, type SessionControl, type SessionInput,
} from "../../training/session";
import { verdictOf } from "../../training/results";
import { trainerOf, type TrainingSettings } from "../../training/settings";
import type { CubeNews, Following, SmartCubeLab } from "../lab";
import type { DrillView, EndView, Feedback, InvalidWhy, PairChip, PromptView, Round, SavingView, SpeedView, Trouble } from "../practiceTypes";
import { executionOf, isRight, middle, recallOf, type Candidate } from "./pick";
import { Saver } from "./saver";
import { comparedOf, compareOf, middleMean, sideOf, speedOf, speedTime, type Compared } from "./speed";
import { TOO_SOON_MS, UNDONE_MS } from "./times";

export interface DrillOptions {
  db: IDBDatabase;
  cube: KPuzzle;
  lab: SmartCubeLab;
  clock: Clock;
  wallClock: () => Date;
  app: { version: string; commit: string | null };
  seed: () => number;
  /** At least one. */
  cases: readonly Candidate[];
  round: Round;
  /** In a speed drill: two algorithms of its pair, to be done in turn. */
  compare: readonly Algorithm[] | null;
  settings: Settings;
  training: TrainingSettings;
  lettering: Lettering;
  hidden: boolean;
  onChange: () => void;
}

/** One session of the trainer, and what saves it. A replaced cube starts another. */
interface Leg {
  session: Session;
  saver: Saver;
  /** Keeps practice with the made-up cube, which only development uses, apart from the real one. */
  simulated: boolean;
}

type FeedbackBody = Feedback extends infer F ? (F extends Feedback ? Omit<F, "id"> : never) : never;

const ONCE: Record<Round, Once | null> = { free: null, today: "right", sort: "asked", speed: null };

const WHY: Record<InvalidReason, InvalidWhy> = {
  disconnected: "connection",
  "moves-missing": "moves",
  "sync-lost": "moves",
  "state-corrected": "moves",
  unconfirmed: "unconfirmed",
  "too-many-turns": "too-long",
  paused: "paused",
  stopped: "paused",
};

/** Same items one level down. */
function same(a: object | null, b: object | null): boolean {
  if (a === null || b === null) return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key as never], b[key as never]));
}
/** The old one if nothing in it changed, so that nothing is drawn again. */
export const keep = <T extends object | null>(old: T, now: T): T => (same(old, now) ? old : now);

/**
 * What to show for a pair. Turns from the cube are by colour. They do the pair only as named in
 * the hold they were made in, and those names then do it in any hold.
 */
export function algorithmText({ text, faceTurns, hold }: Pick<Algorithm, "text" | "faceTurns" | "hold">): { text: string; isTurns: boolean } | null {
  if (text !== null) return { text, isTurns: false };
  if (faceTurns === null || hold === null) return null;
  return { text: faceTurns.map((turn) => turnAsHeld(turn, hold)).join(" "), isTurns: true };
}

export function leavesTurned(cube: KPuzzle, { text }: Algorithm): boolean {
  const parsed = text === null ? null : parseAlg(text);
  return parsed?.ok === true && algOutcome(cube, parsed.alg).endsTurned;
}

/** Missed in a way that makes it worth doing again. */
const wasMissed = (record: AttemptRecord) => record.outcome !== "invalid" && !isRight(record);

export class Drill {
  readonly cases: readonly Candidate[];
  #options: DrillOptions;
  #byCase: Map<string, Candidate>;
  #turned = new Map<string, boolean>();
  #leg: Leg;
  #savers: Saver[] = [];
  #following: Following;
  #stopLooking: () => void;
  #timer: number | null = null;
  #undoneTimer: number | null = null;
  #hidden: boolean;
  /** Why the trainer is held by this class, and not by the user. */
  #held: "hidden" | "not-answering" | null = null;
  /** While the cube is asked where it is, before going on. */
  #returning: object | null = null;
  #finishing = false;
  #isOver = false;
  /** Newest version of every attempt that ended, by leg and number. */
  #results = new Map<string, AttemptRecord>();
  #legs = 0;
  #right = 0;
  #done = 0;
  #speed: SpeedView | null = null;
  #two: readonly [Compared, Compared] | null = null;
  /** The latest wrong attempts since the last right one, by leg and number. */
  #misfits = new Map<string, Misfit & { turns: number }>();
  #otherHold: Hold | null = null;
  #feedback: Feedback | null = null;
  #feedbacks = 0;
  #undoneAt: number | null = null;
  #prompt = { number: 0, leg: 0, appearedAt: -Infinity };
  #view: DrillView | null = null;

  constructor(options: DrillOptions) {
    this.#options = options;
    this.cases = options.cases;
    this.#byCase = new Map(options.cases.map((each) => [each.case, each]));
    this.#hidden = options.hidden;
    if (options.compare) {
      const [a, b] = options.compare.map((each) => comparedOf(each.id, algorithmText(each)!, options.training.hold));
      this.#two = [a, b];
    }
    this.#following = options.lab.followCube((news) => this.#hear(news));
    this.#leg = this.#newLeg(this.#following.tracking, this.cases);
    this.#count();
    this.#stopLooking = options.lab.subscribe(() => {
      this.#look();
      this.#changed();
    });
    this.#control("start");
    this.#look();
  }

  // What the user does

  act(type: PromptAction, prompt: number): void {
    const { number, appearedAt } = this.#prompt;
    if (prompt === number && this.#options.clock.now() - appearedAt < TOO_SOON_MS) return;
    this.#input({ type, prompt, now: this.#now() });
  }
  pause(): void {
    if (this.#held === null) this.#control("pause");
  }
  resume(): void {
    if (this.#held === null) this.#control("resume");
  }
  /** Also for leaving the page. It goes on without it until the last attempts are settled, a few seconds at most. */
  finish(): void {
    if (this.#finishing) return;
    this.#letGo();
    this.#control("stop");
  }
  #letGo(): void {
    this.#finishing = true;
    this.#held = this.#returning = null;
    this.#stopLooking();
    this.#stopUndone();
  }
  /** Tries to save everything that is settled. Never rejects. */
  async saveAgain(): Promise<void> {
    await Promise.all(this.#savers.map((saver) => saver.save()));
  }
  get round(): Round {
    return this.#options.round;
  }
  /** The round ended by itself. */
  get isOver(): boolean {
    return this.#isOver;
  }
  /** Every attempt has its final result. */
  get isSettled(): boolean {
    const { phase, pending } = this.#leg.session;
    return phase === "stopped" && pending.length === 0;
  }
  /** Those still to do, or all of them if the round has no end. */
  get left(): readonly Candidate[] {
    const { left } = this.#leg.session;
    return left ? left.map((name) => this.#byCase.get(name)!) : this.cases;
  }
  setHidden(hidden: boolean): void {
    this.#hidden = hidden;
    this.#look();
    this.#changed();
  }

  // The trainer

  #newLeg(tracking: Following["tracking"], cases: readonly Candidate[]): Leg {
    const { db, cube, round, training, settings, seed, lab, app, wallClock, onChange } = this.#options;
    const startedAt = wallClock().toISOString();
    const leg = { simulated: false } as Leg;
    leg.saver = new Saver(
      db,
      () => ({
        mode: "3-style",
        cube: leg.simulated ? "simulated" : "bluetooth",
        startedAt,
        appVersion: app.version,
        appCommit: app.commit,
        settings,
        trainer: trainerOf(training),
        caseCount: cases.length,
      }),
      onChange,
    );
    this.#savers.push(leg.saver);
    this.#legs += 1;
    const pairs = cases.map((each) => ({ pair: pairOfCase(each.case), algorithmId: each.algorithmId }));
    leg.session = createSession({ cube, cases: pairs, settings: training, random: seededRandom(seed()), tracking, once: ONCE[round], shown: round === "speed" });
    leg.simulated = lab.getState().connection.kind === "simulated";
    return leg;
  }

  #now() {
    return { hostMs: this.#options.clock.now(), wallMs: this.#options.wallClock().getTime() };
  }

  #control(type: SessionControl): void {
    this.#input({ type, now: this.#now() });
  }

  #input(input: SessionInput): void {
    const leg = this.#leg;
    const { session, outputs } = step(leg.session, input);
    leg.session = session;
    const ended = outputs.flatMap((output) => (output.type === "ended" ? [output.attempt] : []));
    const settled = outputs.flatMap((output) => (output.type === "settled" ? [output.attempt] : []));
    this.#noteHolds(ended);
    const news = this.#newsOf(ended, settled);
    if (ended.length > 0 || settled.length > 0) this.#count();
    for (const { record } of settled) leg.saver.add(record);
    if (news) this.#say(news);
    this.#noticeUndone();
    const { attempt } = session;
    if (attempt && (attempt.number !== this.#prompt.number || this.#legs !== this.#prompt.leg)) {
      this.#prompt = { number: attempt.number, leg: this.#legs, appearedAt: input.now.hostMs };
    }
    if (session.phase === "stopped" && session.left?.length === 0 && !this.#finishing) {
      this.#isOver = true;
      this.#letGo();
    }
    // Last, because the controller may tell more news at once.
    if (outputs.some(({ type }) => type === "request-facelets")) void this.#options.lab.confirmNow();
    this.#schedule();
    this.#changed();
  }

  #schedule(): void {
    const { clock } = this.#options;
    if (this.#timer !== null) clock.clearTimeout(this.#timer);
    this.#timer = null;
    const { session, saver } = this.#leg;
    const at = nextCallAt(session);
    if (at !== null) {
      this.#timer = clock.setTimeout(() => {
        this.#timer = null;
        this.#input({ type: "tick", now: this.#now() });
      }, Math.max(0, at - clock.now()));
    } else if (session.phase === "stopped" && this.#finishing) {
      this.#following.stop();
      saver.end(this.#options.wallClock().toISOString());
    }
  }

  // The cube

  #hear(news: CubeNews): void {
    if (news.type === "event") {
      this.#leg.simulated = this.#options.lab.getState().connection.kind === "simulated";
      return this.#input({ type: "cube", now: this.#now(), event: news.event, tracking: news.tracking });
    }
    if (news.type === "slept") {
      this.#hold("hidden");
      this.#look();
      return;
    }
    // Nothing more comes from that cube, so its last attempts can never be confirmed.
    const old = this.#leg;
    const wasPaused = old.session.phase === "paused" && this.#held === null;
    this.#control("stop");
    if (nextCallAt(old.session) !== null) this.#input({ type: "tick", now: { ...this.#now(), hostMs: nextCallAt(old.session)! } });
    if (this.#finishing) return;
    old.saver.end(this.#options.wallClock().toISOString());
    this.#held = this.#returning = null;
    this.#leg = this.#newLeg(null, this.left);
    this.#control("start");
    if (wasPaused) this.#control("pause");
    this.#look();
  }

  /** Holds the trainer, or lets it go on, as the page and the cube are now. */
  #look(): void {
    if (this.#finishing) return;
    if (this.#hidden) return this.#hold("hidden");
    if (this.#isUnanswered()) return this.#hold("not-answering");
    if (this.#held === null || this.#returning) return;
    const returning = (this.#returning = {});
    void this.#options.lab.confirmNow().then(() => {
      if (returning !== this.#returning) return;
      this.#returning = null;
      // Whether it came or not: without it the trainer waits, or nothing gets confirmed.
      if (this.#hidden || this.#isUnanswered()) return;
      this.#held = null;
      this.#control("resume");
    });
  }

  #isUnanswered(): boolean {
    const { connection, cube } = this.#options.lab.getState();
    return connection.status === "connected" && cube.request === "unanswered";
  }

  #hold(why: "hidden" | "not-answering"): void {
    this.#returning = null;
    const { phase } = this.#leg.session;
    // If the user paused, only he resumes.
    if (this.#held === null && phase !== "running" && phase !== "waiting") return;
    const already = this.#held !== null;
    this.#held = why;
    if (!already) this.#control("pause");
  }

  // What to say

  #lettersOf(name: string): string {
    const pair = pairOf(name);
    return pair ? pairLetters(this.#options.lettering, pair) : name;
  }

  /** Of a comparison, `side` is the algorithm that is meant. */
  #isTurned(name: string, side = -1): boolean {
    const algorithm = this.#options.compare?.[side] ?? this.#byCase.get(name)!.algorithm;
    let turned = this.#turned.get(algorithm.id);
    if (turned === undefined) this.#turned.set(algorithm.id, (turned = leavesTurned(this.#options.cube, algorithm)));
    return turned;
  }

  /** Looks for another hold in which his wrong attempts are right. */
  #noteHolds(ended: readonly Ended[]): void {
    const { cube } = this.#options;
    let changed = false;
    const note = (number: number, name: string, turns: number, noPair: boolean, holds: () => Hold[]) => {
      const key = `${this.#legs}:${number}`;
      const old = this.#misfits.get(key);
      if (old?.turns === turns) return;
      changed = true;
      // It may have been right before he turned on.
      const all = new Set([...(old?.holds ?? []), ...holds()]);
      this.#misfits.set(key, { name, turns, noPair: noPair || old?.noPair === true, holds: [...all] });
      if (this.#misfits.size > MISFITS) this.#misfits.delete(this.#misfits.keys().next().value!);
    };
    for (const { number, record } of ended) {
      const { outcome, done, moves, startFacelets } = record;
      if (outcome === "correct") {
        changed = true;
        this.#misfits.clear();
      } else if (outcome !== "invalid" && done !== null) {
        const start = parseFacelets(cube, startFacelets);
        if (start.ok) note(number, record.case, moves.length, done === "other", () => holdsFor(cube, start.state, applyMoves(start.state, moves), record.case));
      }
    }
    const { attempt, chain } = this.#leg.session;
    if (attempt?.did && chain) note(attempt.number, attempt.name, attempt.turns.length, true, () => holdsFor(cube, attempt.base, chain.state, attempt.name));
    if (changed) this.#otherHold = likelyHold([...this.#misfits.values()]);
  }

  /** Notes the results, and gives what to say about them, if anything. */
  #newsOf(ended: readonly Ended[], settled: readonly Ended[]): FeedbackBody | null {
    let news: FeedbackBody | null = null;
    const key = ({ number }: Ended) => `${this.#legs}:${number}`;
    let interrupted = 0;
    for (const each of ended) {
      const { record } = each;
      this.#results.set(key(each), record);
      // Without a turn, or at the end, nothing of his was lost.
      if (record.outcome === "invalid" && (record.moves.length === 0 || record.invalidReason === "stopped")) continue;
      if (record.outcome === "invalid") interrupted++;
      news = this.#describe(each);
    }
    const takenBack = settled.filter((each) => each.record.outcome === "invalid" && this.#results.get(key(each))?.outcome !== "invalid");
    for (const each of settled) this.#results.set(key(each), each.record);
    const last = takenBack.at(-1);
    if (!last) return news;
    return { kind: "invalid", letters: this.#lettersOf(last.record.case), reason: WHY[last.record.invalidReason!], takenBack: true, count: takenBack.length + interrupted };
  }

  #describe({ record, putBack }: Ended): FeedbackBody {
    const { outcome, done, recovered } = record;
    const { hinted, executionMs, recallMs } = this.round === "speed" ? { hinted: false, executionMs: speedTime(record), recallMs: null } : record;
    const letters = this.#lettersOf(record.case);
    switch (outcome) {
      case "correct": {
        const side = this.#two ? sideOf(record, this.#two) : -1;
        const countsFor = this.#two && executionMs !== null ? (["A", "B"] as const)[side] ?? "neither" : null;
        return { kind: "correct", letters, recovered, hinted, putBack: putBack > 0, executionMs, recallMs, turned: this.#isTurned(record.case, side), countsFor };
      }
      case "incorrect":
        return { kind: "incorrect", letters, did: done === null || done === "other" ? null : this.#lettersOf(done), inverse: done === inverseCase(record.case) };
      case "skipped":
      case "timeout":
        return { kind: outcome, letters, sorting: this.round === "sort" };
      case "invalid":
        return { kind: "invalid", letters, reason: record.invalidReason === "paused" ? (this.#held ?? "paused") : WHY[record.invalidReason!], takenBack: false, count: 1 };
    }
  }

  #say(body: FeedbackBody | null): void {
    this.#stopUndone();
    this.#feedback = body && ({ ...body, id: ++this.#feedbacks } as Feedback);
  }

  #noticeUndone(): void {
    const { undone, prompt } = viewOf(this.#leg.session);
    if (!undone || undone.atMs === this.#undoneAt) return;
    this.#undoneAt = undone.atMs;
    this.#say({ kind: "undone", letters: this.#lettersOf(prompt!.name), maybeMistake: undone.maybeMistake });
    this.#undoneTimer = this.#options.clock.setTimeout(() => {
      this.#undoneTimer = null;
      this.#say(null);
      this.#changed();
    }, UNDONE_MS);
  }

  #stopUndone(): void {
    if (this.#undoneTimer !== null) this.#options.clock.clearTimeout(this.#undoneTimer);
    this.#undoneTimer = null;
  }

  #count(): void {
    this.#done = this.#right = 0;
    for (const record of this.#results.values()) {
      if (record.outcome === "correct" || record.outcome === "incorrect" || record.outcome === "timeout") this.#done++;
      if (this.round === "speed" ? record.outcome === "correct" : isRight(record)) this.#right++;
    }
    if (this.round !== "speed") return;
    const [{ letters, algorithm }] = this.cases;
    const parsed = parseAlg(algorithm.text ?? "");
    const { hold } = this.#options.training;
    const records = [...this.#results.values()];
    this.#speed = { ...speedOf(letters, records, parsed.ok ? parsed.alg : null, hold), compare: this.#two && compareOf(records, this.#two, hold) };
  }

  // What the screens show

  #changed(): void {
    this.#options.onChange();
  }

  /** The same object until something in it changes. */
  get view(): DrillView {
    const view = viewOf(this.#leg.session);
    const paused = view.phase === "paused" && this.#held === null;
    const phase = view.phase === "recall" || view.phase === "execution" ? view.phase : paused ? "paused" : "waiting";
    const old = this.#view;
    const { last } = view;
    let retry: DrillView["retry"] = null;
    if (view.phase === "execution") retry = { action: "retry", letters: this.#lettersOf(view.prompt!.name) };
    else if (view.canRetryLast) retry = { action: "retry-last", letters: this.#lettersOf(last!.record.case) };
    const next: DrillView = {
      phase,
      pausedIdle: view.pausedIdle,
      trouble: this.#trouble(view.waitingFor),
      prompt: keep(old?.prompt ?? null, view.prompt && this.#promptView(view.prompt)),
      didOther: view.did === "other",
      retry: keep(old?.retry ?? null, retry),
      queued: view.queued !== null,
      notConfirming: view.notConfirming,
      feedback: this.#feedback,
      right: this.#right,
      done: this.#done,
      round: this.round,
      left: view.left,
      hold: this.#options.training.hold,
      // Its way out of a wrong one is Pause, which a speed drill does not have.
      otherHold: this.round === "speed" ? null : this.#otherHold,
      speed: this.#speed,
    };
    return (this.#view = old ? keep(old, next) : next);
  }

  #promptView({ number, name, hinted }: { number: number; name: string; hinted: boolean }): PromptView {
    const compare = this.#speed?.compare;
    const shown = compare ? compare.sides[compare.now] : algorithmText(this.#byCase.get(name)!.algorithm);
    return { number, letters: this.#lettersOf(name), algorithm: shown?.text ?? null, isTurns: shown?.isTurns ?? false, turned: this.#isTurned(name, compare?.now), shown: hinted };
  }

  #trouble(waitingFor: ReturnType<typeof viewOf>["waitingFor"]): Trouble | null {
    if (this.#options.lab.getState().connection.status !== "connected") return "disconnected";
    if (this.#isUnanswered() || this.#held === "not-answering") return "not-answering";
    if (this.#held === "hidden") return "returning";
    if (waitingFor === "serials") return "unnumbered";
    return this.#leg.session.phase === "waiting" ? "sync" : null;
  }

  get end(): EndView {
    const all = [...this.#results.values()];
    const right = all.filter(isRight);
    const onePair = this.cases.length === 1;
    const recalls = onePair ? [] : all.map(recallOf).filter((ms) => ms !== null);
    const executions = all.map(executionOf).filter((ms) => ms !== null);
    const isSorting = this.round === "sort";
    /** Whether each pair was right at the first try. While sorting the last one counts: he may have taken a "don't know" back. */
    const results = new Map<string, boolean>();
    for (const record of all) {
      const verdict = verdictOf(record);
      if (verdict !== null && (isSorting || !results.has(record.case))) results.set(record.case, verdict === "right");
    }
    const missed = new Set(isSorting ? [...results].flatMap(([name, isKnown]) => (isKnown ? [] : [name])) : all.filter(wasMissed).map((record) => record.case));
    return {
      done: this.#done,
      right: this.#right,
      recovered: right.filter(({ recovered }) => recovered).length,
      turnedBefore: right.filter(({ recovered, leadIn }) => !recovered && leadIn.length > 0).length,
      hinted: all.filter(({ outcome, hinted }) => outcome === "correct" && hinted).length,
      skipped: all.filter(({ outcome }) => outcome === "skipped").length,
      notCounted: all.filter(({ outcome, invalidReason, moves }) => outcome === "invalid" && invalidReason !== "stopped" && moves.length > 0).length,
      recallMs: middle(recalls),
      recallAverageMs: middleMean(recalls),
      executionMs: middle(executions),
      executionAverageMs: middleMean(executions),
      onePair,
      again: this.cases.filter((each) => missed.has(each.case)).sort((a, b) => (a.letters < b.letters ? -1 : 1)) satisfies PairChip[],
      settling: !this.isSettled,
      round: this.round,
      stopped: !this.#isOver,
      asked: results.size,
      known: [...results.values()].filter(Boolean).length,
      after: null,
      speed: this.#speed,
    };
  }

  get saving(): SavingView {
    const views = this.#savers.map((saver) => saver.view);
    return {
      problem: views.find(({ problem }) => problem !== null)?.problem ?? null,
      waiting: views.reduce((sum, { waiting }) => sum + waiting, 0),
      lost: views.reduce((sum, { lost }) => sum + lost, 0),
    };
  }
}
