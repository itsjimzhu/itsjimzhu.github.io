/**
 * The continuous 3-style trainer: which case to show, whether it was done, what was done
 * instead and how long it took. No screens, storage, Bluetooth, timers or clocks.
 *
 *     let session = createSession({ cube, cases, settings, random, tracking });
 *     const { session: next, outputs } = step(session, input);
 *
 * Pass every device event with the tracking that `track` gave for it, in order, the
 * user's actions, and a "tick" at `nextCallAt(session)`. A late tick is fine. Everything
 * is pure, so the same options and inputs always give the same outputs. Draw `viewOf`.
 *
 * Judging. An attempt is right when the state is exactly its starting state with the
 * pair done, in the hold of the settings, at any turn. That state starts the next one.
 * - Turns are taken from `movesBetween`, never from the events, and every state between
 *   is checked in the order the cube made them. So late or repeated events are harmless.
 * - After `restMs` without a turn, the state is remembered. If the pair is then done from
 *   there and nothing is turned for `judgeMs`, the attempt is right, but `recovered`. It
 *   does not count if it leads back to an earlier resting state: undoing BA is not doing AB.
 * - After `judgeMs`, if everything since the start is another pair, the attempt is
 *   incorrect. If it is no pair the attempt stays open, because it may be a hesitation.
 * - Turns right after a match that cancel out, with no rest among them, are the end of
 *   the last algorithm. They are kept in `leadIn` and count for nothing.
 * - Undoing a mistake is no attempt either. If the turns lead back to where the last
 *   incorrect attempt began, they go to `leadIn` too, and the prompt and its recall start
 *   again from there. Then the mistake before that one can be undone, and so on. If that is
 *   the goal, as when the same case is asked again after its inverse, it is right: the cube
 *   cannot tell undoing the one from doing the other.
 * - But doing the inverse of what is asked can lead back there too: asked AB the user does
 *   BA, and then, asked BA, does AB. So if the prompt is the inverse of the case asked then, or
 *   is what was done then, only the mistake's own turns backwards are undoing. Anything else
 *   is judged as usual. If that AB is exactly the BA backwards, nothing can tell. It counts
 *   as undoing, the view says `maybeMistake`, and `leadIn` keeps the turns.
 * - Turns put back before the pair count for nothing. If the state was back at the start of
 *   the attempt, the pair began after the last time that it was. The turns before go to
 *   `leadIn`, so the turning time starts, and the recall ends, at the first turn of the pair.
 * - No turn is left out silently: `leadIn` has every turn since the attempt before that is
 *   in no attempt, also those made while paused or before a prompt that was dropped.
 * - If the list has one case, `judgeRepeatedMs` is the pause before naming another pair.
 *   A recovered attempt still needs only `judgeMs`.
 * - A pause also counts as a rest if only the cube's own times show it, because the turns
 *   arrived in a bunch.
 *
 * No wrong "correct" may stand:
 * - `missedMoves` above 0 while in sync means that turns are still coming. `movesBetween`
 *   says "awaiting-moves", and nothing is judged until they arrive or `lateMovesMs` passes.
 * - Any break makes the open attempt invalid: lost sync, a disconnection, missing turns, or
 *   a corrected state. `movesBetween` finds every break that matters. `discontinuities`
 *   is not used, because it also rises when the state was replaced by the same one.
 * - An attempt is "ended" at once, so that practice flows, but it is "settled" only when
 *   the cube sends its own state and every turn up to there agrees. If a break comes first,
 *   a "correct" or "incorrect" is settled as invalid. Save only what is settled.
 * - So the state is asked for when an attempt ends, and at the first rest of an attempt and
 *   after a longer pause if it is not confirmed. That can also show a turn that was lost.
 *
 * Actions. One about a prompt names it, and does nothing if another is shown by then. If a
 * recovered match only waits for its pause, an action accepts it first. If turns are late,
 * the action waits for them, for `lateMovesMs` at most: see `queued` in the view. Of
 * several, the last one counts, but only "stop" or "resume" replaces a waiting "pause", and
 * nothing replaces a waiting "stop".
 *
 * Rounds that end. Without `once`, pairs keep coming until "stop". With it, each pair leaves
 * the list: with "right" when it is done from memory, and with "asked" after any attempt that
 * says something. Then the session stops by itself.
 * - A pair leaves for good only when that attempt is settled. If it turns out to be invalid,
 *   the pair comes back. So after the last pair the session waits for the cube to confirm it,
 *   as long as that takes, and the view says "confirming". "stop" ends that as usual.
 * - "asked" is for sorting. There, "skip" means that he does not know the pair, and is saved
 *   as `hinted`: see `verdictOf` in results.ts. Nothing is asked twice, unless the user retries.
 *   Then it is asked as if it had not been: the algorithm is only shown if it was before.
 * - "retry" and "retry-last" work as always, also for a pair that has left.
 */
import { pairBetween, pairTarget, type Pair } from "../algs/pairs";
import { applyMove, statesEqual, toFacelets, type CubeState, type KPuzzle } from "../cube/state";
import type { QuarterTurn } from "../cube/moves";
import { movesBetween, type Tracking } from "../device/tracker";
import type { DeviceEvent, MoveEvent } from "../device/types";
import { caseOf } from "../storage/cases";
import type { Attempt, InvalidReason } from "../storage/types";
import { inverseCase, pairOfCase } from "./cases";
import { choose, chooseFrom, forget, newChooser, noteResult, type Chooser, type Random } from "./choose";
import { isRight, verdictOf } from "./results";
import { settingsProblem, type TrainingSettings } from "./settings";
import { timeMoves, timeRecall } from "./timing";
import { cancelOut } from "./undo";

/** Far above any real attempt, and well within what can be saved. */
export const MAX_TURNS = 1000;
/** Resting states remembered in one attempt. The oldest are forgotten first. */
const MAX_RESTS = 50;
/** Mistakes in a row that can still be undone. */
const MAX_MISTAKES = 10;
/** After this many timeouts in a row without a turn, nobody is there. */
export const IDLE_TIMEOUTS = 3;
/** With this many attempts not confirmed, something is wrong with the cube's answers. */
export const MANY_UNCONFIRMED = 3;

export interface Now {
  /** `performance.now()`, the same clock as `hostReceivedMs`. Decides everything. */
  hostMs: number;
  /** `Date.now()`. Only for the dates in an attempt. */
  wallMs: number;
}

/** For the whole session, whatever is on the screen. */
export type SessionControl = "start" | "pause" | "resume" | "stop";
/**
 * About one prompt. "retry" asks it again from the state now. "retry-last" goes back to the
 * case before it, if that was not done, and this one comes after that.
 */
export type PromptAction = "show-algorithm" | "skip" | "retry" | "retry-last";

type ControlAction = { [Type in SessionControl]: { type: Type } }[SessionControl];
/** `prompt` is the number of the prompt that the user was looking at. */
type Action = ControlAction | { type: PromptAction; prompt: number };

export type SessionInput =
  /** `tracking` is what `track` gave for this event. */
  | { type: "cube"; now: Now; event: DeviceEvent; tracking: Tracking }
  | { type: "tick"; now: Now }
  /** The letters of this prompt were being said until now. */
  | { type: "said"; now: Now; prompt: number }
  | (Action & { now: Now });

export type SessionOutput =
  /** For the screen, at once. It can still turn out to be invalid. */
  | { type: "ended"; attempt: Ended }
  /** The final answer, once for each ended attempt and in the same order. Save this one. */
  | { type: "settled"; attempt: Ended }
  /** Ask the cube for its state, through the one place that does so: see docs/ARCHITECTURE.md. */
  | { type: "request-facelets" };

export interface TrainingCase {
  pair: Pair;
  /** The main algorithm for the case, or null if there is none. */
  algorithmId: string | null;
}

export interface SessionOptions {
  cube: KPuzzle;
  /** Any mix of buffers. For one case again and again, give only that one. */
  cases: readonly TrainingCase[];
  settings: TrainingSettings;
  random: Random;
  /** The tracking so far, or null if there is no cube yet. */
  tracking: Tracking | null;
  /** When a pair is not asked again, so that the round ends. Null or left out: never. */
  once?: Once | null;
}

export type Once = "right" | "asked";

/** The fields of a saved `Attempt`, apart from its id and session. */
export type AttemptRecord = Omit<Attempt, "id" | "sessionId" | "startFacelets"> & { startFacelets: string };

export interface Ended {
  /** The same as in the record. */
  number: number;
  record: AttemptRecord;
  /** How many turns were put back before the pair. They are the last ones in `leadIn`. Not saved by itself. */
  putBack: number;
}

interface Turn {
  event: MoveEvent;
  /** The time used for pauses. It never goes back. */
  atMs: number;
  /** When the app got round to it. */
  processedMs: number;
}

interface Rest {
  state: CubeState;
  goal: CubeState;
  /** How many turns came before it. At least 1. */
  after: number;
}

/** An incorrect attempt that can still be undone. */
interface Mistake {
  asked: string;
  done: string | null;
  /** Where it began. */
  from: CubeState;
  /** Its turns, and any after it that were not undone. Not those of the open attempt or of a later mistake. */
  moves: readonly QuarterTurn[];
}

/** `maybeMistake`: what was asked is what these turns do backwards, so it may have been another mistake. */
export interface Undone {
  /** On the host's clock, like `shownAtMs`. */
  atMs: number;
  maybeMistake: boolean;
}

/** To ask next, without choosing. */
interface Asked {
  name: string;
  hinted: boolean;
}

interface OpenAttempt {
  number: number;
  name: string;
  shownAtMs: number;
  promptedAt: string;
  /** When the time limit ends it. */
  limitAt: number;
  base: CubeState;
  goal: CubeState;
  turns: readonly Turn[];
  rests: readonly Rest[];
  /** True while turns may still belong to the algorithm before. */
  settlingIn: boolean;
  leadIn: readonly Turn[];
  hinted: boolean;
  did: "other" | null;
  /** Whether the cube was asked for its state at a rest. */
  asked: boolean;
  /**
   * The attempt as it was, if its turns have just undone a mistake. An algorithm can pass
   * through that state by chance, so it still counts from the old start until there is a rest.
   */
  beforeUndo: OpenAttempt | null;
  undone: Undone | null;
}

export type Phase = "idle" | "waiting" | "running" | "paused" | "stopped";

/** Never changes: `step` gives a new one. Read it through `viewOf`. */
export interface Session {
  readonly cube: KPuzzle;
  readonly settings: TrainingSettings;
  readonly algorithmIds: ReadonlyMap<string, string | null>;
  /** "running" exactly when there is an open attempt. */
  readonly phase: Phase;
  readonly clockMs: number;
  readonly tracking: Tracking | null;
  /** How far turns have been followed. `cursor` is the point to ask `movesBetween` from. */
  readonly chain: { readonly cursor: Tracking; readonly state: CubeState } | null;
  readonly awaitingSince: number | null;
  readonly attempt: OpenAttempt | null;
  readonly lastTurnAt: number;
  /** The cube's own time for that turn. */
  readonly lastTurnDeviceMs: number | null;
  /** What has been done since the last turn: `rest`, `judge` and `nameOther`. */
  readonly rested: boolean;
  readonly judged: boolean;
  readonly named: boolean;
  /** Whether the cube's state was asked for since the last turn. */
  readonly asked: boolean;
  /** Newest last. Each until it is undone, and all until something is done right. */
  readonly mistakes: readonly Mistake[];
  /** Turns since the last attempt that belong to none. The next prompt takes them as its `leadIn`. */
  readonly loose: readonly Turn[];
  /** An action that waits for late turns. */
  readonly queued: Action | null;
  /** Timeouts in a row without a turn. */
  readonly idle: number;
  readonly prompts: number;
  readonly chooser: Chooser;
  readonly once: Once | null;
  /** The cases that no settled attempt has taken off the list. Null if the round has no end. */
  readonly left: readonly string[] | null;
  readonly retry: Asked | null;
  /** The case that "retry-last" replaced. It comes after that one. */
  readonly putOff: Asked | null;
  /** Ended, but not settled. */
  readonly pending: readonly Ended[];
  /** After stopping: when to give up on `pending`. */
  readonly closeAt: number;
  readonly last: Ended | null;
  /** The number of the latest attempt that is `hinted` only because he skipped it while sorting. Nothing was shown. */
  readonly notShown: number | null;
}

export interface SessionView {
  /** "recall" and "execution" are before and after the first turn. */
  phase: "idle" | "waiting" | "recall" | "execution" | "paused" | "stopped";
  /**
   * "serials": this cube does not number its turns, so a lost one could go unseen.
   * "confirming": every pair was asked, and the cube has yet to confirm the last ones.
   */
  waitingFor: "sync" | "serials" | "late-moves" | "confirming" | null;
  /** How many pairs are left, with the one that is shown. Null if the round has no end. */
  left: number | null;
  prompt: { number: number; name: string; pair: Pair; algorithmId: string | null; hinted: boolean; shownAtMs: number } | null;
  /** "other" if, after a pause, what was done so far is no pair. The attempt is still open. */
  did: "other" | null;
  /**
   * Turns were forgiven while this prompt was shown, because they undid a mistake. Show
   * "Undone" for a moment from `atMs`. Null once the prompt is gone.
   */
  undone: Undone | null;
  /**
   * The last attempt that ended, leaving out invalid ones without a turn: the user did
   * nothing in those. It changes if that one is found to be invalid.
   */
  last: Ended | null;
  /** Whether "retry-last" would do something: the last attempt was not done, and is not what is asked now. */
  canRetryLast: boolean;
  /** An action that waits for late turns. Show that it was taken. */
  queued: SessionControl | PromptAction | null;
  /** Paused by itself, because nobody was there. */
  pausedIdle: boolean;
  /** How many attempts are not settled yet. */
  unconfirmed: number;
  /** The cube has stopped confirming attempts. Warn: unless it answers, they will all be invalid. */
  notConfirming: boolean;
}

/** Throws if the options make no sense. */
export function createSession({ cube, cases, settings, random, tracking, once = null }: SessionOptions): Session {
  const problem = settingsProblem(settings);
  if (problem) throw new Error(problem);
  if (cases.length === 0) throw new Error("There is no case to train.");
  if (once === "asked" && settings.besideInverse) throw new Error("A sorting round cannot put each pair beside its inverse.");
  // Finds an impossible pair now, not when it is chosen.
  cases.forEach(({ pair }) => pairTarget(cube, pair, settings.hold));
  const algorithmIds = new Map(cases.map(({ pair, algorithmId }) => [caseOf(pair), algorithmId]));
  return {
    cube,
    settings: { ...settings },
    algorithmIds,
    phase: "idle",
    clockMs: -Infinity,
    tracking,
    chain: null,
    awaitingSince: null,
    attempt: null,
    lastTurnAt: -Infinity,
    lastTurnDeviceMs: null,
    rested: true,
    judged: true,
    named: true,
    asked: false,
    mistakes: [],
    loose: [],
    queued: null,
    idle: 0,
    prompts: 0,
    chooser: newChooser([...algorithmIds.keys()], random),
    once,
    left: once && [...algorithmIds.keys()],
    retry: null,
    putOff: null,
    pending: [],
    closeAt: Infinity,
    last: null,
    notShown: null,
  };
}

/** When to send the next "tick", on the host's clock. It can be in the past. Null if there is nothing to wait for. */
export function nextCallAt(session: Session): number | null {
  return nextDeadline(session)?.at ?? null;
}

export function viewOf(session: Session): SessionView {
  const { phase, attempt, algorithmIds, awaitingSince, last, pending, tracking } = session;
  const active = phase === "running" || phase === "waiting";
  const unnumbered = tracking?.status === "synced" && tracking.serial === null;
  return {
    phase: phase !== "running" ? phase : attempt!.turns.length > 0 ? "execution" : "recall",
    waitingFor: active && awaitingSince !== null ? "late-moves" : phase !== "waiting" ? null : isAllAsked(session) ? "confirming" : unnumbered ? "serials" : "sync",
    left: session.left && new Set([...stillLeft(session), ...(attempt ? [attempt.name] : [])]).size,
    prompt: attempt && {
      number: attempt.number,
      name: attempt.name,
      pair: pairOfCase(attempt.name),
      algorithmId: algorithmIds.get(attempt.name)!,
      hinted: attempt.hinted,
      shownAtMs: attempt.shownAtMs,
    },
    did: attempt?.did ?? null,
    undone: attempt?.undone ?? null,
    last,
    canRetryLast: canRetryLast(session),
    queued: session.queued?.type ?? null,
    pausedIdle: phase === "paused" && session.idle >= IDLE_TIMEOUTS,
    unconfirmed: pending.length,
    notConfirming: pending.length >= MANY_UNCONFIRMED,
  };
}

/** A copy of the session that one `step` works on. The values in it are still never changed. */
type Draft = { -readonly [K in keyof Session]: Session[K] } & { now: Now; outputs: SessionOutput[] };

export function step(session: Session, input: SessionInput): { session: Session; outputs: SessionOutput[] } {
  if (input.type === "cube" && !["move", "facelets", "connection"].includes(input.event.type)) return { session, outputs: [] };
  const d: Draft = { ...session, now: input.now, outputs: [] };
  if (input.type === "cube") {
    onCube(d, input.event, input.tracking);
    runQueued(d);
  } else {
    advanceTo(d, d.now.hostMs);
    if (input.type === "said") startRecall(d, input.prompt);
    else if (input.type !== "tick") act(d, input);
  }
  const { now: _, outputs, ...next } = d;
  return { session: next, outputs };
}

// ---- Time

const wallAt = ({ now }: Draft, hostMs: number) => new Date(now.wallMs + hostMs - now.hostMs).toISOString();

function nextDeadline(s: Session): { at: number; run: (d: Draft, at: number) => void } | null {
  const { restMs, judgeMs, judgeRepeatedMs, lateMovesMs } = s.settings;
  if (s.phase === "stopped") return s.pending.length > 0 ? { at: s.closeAt, run: (d) => settle(d, "unconfirmed") } : null;
  if (s.phase !== "running" && s.phase !== "waiting") return null;
  if (s.awaitingSince !== null) return { at: s.awaitingSince + lateMovesMs, run: giveUpWaiting };
  if (!s.attempt) {
    // Only the last answers are missing. Turned since, so the cube has to be asked again.
    return s.left && s.chain && s.pending.length > 0 && !s.asked ? { at: s.lastTurnAt + restMs, run: ask } : null;
  }
  const { limitAt } = s.attempt;
  const pause = !s.rested
    ? { at: s.lastTurnAt + restMs, run: rest }
    : !s.judged
      ? { at: s.lastTurnAt + judgeMs, run: judge }
      : !s.named
        ? { at: s.lastTurnAt + judgeRepeatedMs, run: nameOther }
        : null;
  if (pause && pause.at <= limitAt) return pause;
  return limitAt === Infinity ? null : { at: limitAt, run: timeOut };
}

/** Does everything that was due by then, in order, as if each had been called on time. */
function advanceTo(d: Draft, hostMs: number) {
  for (let next = nextDeadline(d); next && next.at <= hostMs; next = nextDeadline(d)) {
    d.clockMs = Math.max(d.clockMs, next.at);
    next.run(d, next.at);
  }
  d.clockMs = Math.max(d.clockMs, hostMs);
}

function rest(d: Draft) {
  d.rested = true;
  rememberRest(d);
  if (d.attempt!.asked || isConfirmed(d)) return;
  d.attempt = { ...d.attempt!, asked: true };
  ask(d);
}

/** The state now can be where the accepted part begins. */
function rememberRest(d: Draft) {
  const { turns, rests } = d.attempt!;
  const { state } = d.chain!;
  d.attempt = { ...d.attempt!, settlingIn: false, beforeUndo: null };
  if (turns.length > 0) {
    const goal = goalFrom(d, state, d.attempt.name);
    d.attempt.rests = [...rests, { state, goal, after: turns.length }].slice(-MAX_RESTS);
  }
}

function judge(d: Draft) {
  d.judged = true;
  d.named = true;
  const did = whatWasDone(d);
  if (isPair(did)) {
    if (d.algorithmIds.size > 1) {
      nameOther(d);
      return;
    }
    d.named = false;
  } else {
    const match = recovery(d);
    if (match) {
      finish(d, match);
      return;
    }
    d.attempt = { ...d.attempt!, did };
  }
  // A pause this long is worth asking again for.
  if (!d.asked && !isConfirmed(d)) ask(d);
}

/** Another pair was done. With one case, only after a longer pause: it may be half-way through its own algorithm. */
function nameOther(d: Draft) {
  d.named = true;
  const did = whatWasDone(d);
  // An action may have begun another attempt since.
  if (!isPair(did)) return;
  end(d, "incorrect", d.attempt!.turns.at(-1)!.atMs, { done: did });
  begin(d);
}

/** Asks for the cube's state. The answer can only be compared if the cube has not turned since. */
function ask(d: Draft) {
  d.asked = true;
  d.outputs.push({ type: "request-facelets" });
}

/** Whether every attempt is settled, and the cube itself has sent the state now. */
function isConfirmed({ chain, pending }: Draft): boolean {
  const { cursor, state } = chain!;
  return pending.length === 0 && state === cursor.state && movesBetween(cursor, cursor).status === "complete";
}

function timeOut(d: Draft, at: number) {
  const { settings, lastTurnAt } = d;
  // It may be done already, and only waiting for the pause.
  if (at < lastTurnAt + settings.judgeMs && recovery(d)) {
    d.attempt = { ...d.attempt!, limitAt: lastTurnAt + settings.judgeMs };
    return;
  }
  const { turns } = d.attempt!;
  end(d, "timeout", at, { done: whatWasDone(d) });
  d.idle = turns.length > 0 ? 0 : d.idle + 1;
  if (d.idle >= IDLE_TIMEOUTS) d.phase = "paused";
  else begin(d);
}

function giveUpWaiting(d: Draft, at: number) {
  breakChain(d, "moves-missing", at);
  join(d);
  runQueued(d);
}

// ---- The cube

function onCube(d: Draft, event: DeviceEvent, tracking: Tracking) {
  // Only up to this event: others may be waiting, so the time since then is not a pause.
  const at = Math.min(Math.max(event.hostReceivedMs, d.clockMs), Math.max(d.now.hostMs, d.clockMs));
  if (d.awaitingSince !== null) advanceTo(d, at);
  d.tracking = tracking;
  if (!d.chain) {
    advanceTo(d, at);
    join(d);
    return;
  }

  const link = movesBetween(d.chain.cursor, tracking);
  if (link.status === "incomplete") {
    advanceTo(d, at);
    if (link.reason === "awaiting-moves") {
      d.awaitingSince ??= at;
      return;
    }
    breakChain(d, whyBroken(tracking, link.reason === "states-disagree"), at);
    join(d);
    return;
  }

  if (d.awaitingSince !== null) {
    d.awaitingSince = null;
    // Turns were on their way, so that was not a pause.
    d.lastTurnAt = at;
  }
  for (const move of link.moves) {
    const movedAt = Math.min(Math.max(move.hostReceivedMs, d.clockMs), at);
    advanceTo(d, movedAt);
    if (d.attempt && !d.rested && restedOnCube(d, move)) rememberRest(d);
    turn(d, move, movedAt);
  }
  advanceTo(d, at);
  d.chain = { cursor: tracking, state: tracking.state! };
  if (movesBetween(tracking, tracking).status === "complete") settle(d, null);
  if (d.phase === "waiting") begin(d);
}

/** The turns may have arrived in a bunch, but the cube timed a pause before this one. */
function restedOnCube({ lastTurnDeviceMs, settings }: Draft, { deviceMs }: MoveEvent): boolean {
  return lastTurnDeviceMs !== null && deviceMs !== null && deviceMs - lastTurnDeviceMs >= settings.restMs;
}

function whyBroken({ status, reason }: Tracking, corrected: boolean): InvalidReason {
  if (corrected || reason === "snapshot-mismatch") return "state-corrected";
  if (status === "synced" || reason === "missing-moves") return "moves-missing";
  return reason === "disconnected" ? "disconnected" : "sync-lost";
}

/** Starts following the cube, if its state can be trusted and its turns are numbered. */
function join(d: Draft) {
  const { tracking } = d;
  if (tracking?.status !== "synced" || tracking.serial === null) return;
  d.chain = { cursor: tracking, state: tracking.state! };
  if (d.phase === "waiting") begin(d);
}

function breakChain(d: Draft, reason: InvalidReason, at: number) {
  if (d.attempt) {
    end(d, "invalid", at, { reason });
    d.phase = "waiting";
  }
  settle(d, reason === "state-corrected" ? reason : "unconfirmed");
  d.chain = null;
  d.awaitingSince = null;
  d.mistakes = [];
  d.loose = [];
  d.lastTurnDeviceMs = null;
}

function turn(d: Draft, event: MoveEvent, atMs: number) {
  const state = applyMove(d.chain!.state, event.move);
  d.chain = { ...d.chain!, state };
  d.lastTurnAt = atMs;
  d.lastTurnDeviceMs = event.deviceMs;
  d.rested = false;
  d.judged = false;
  d.named = false;
  d.asked = false;
  d.idle = 0;
  const made: Turn = { event, atMs, processedMs: d.now.hostMs };
  if (!d.attempt) {
    d.loose = [...d.loose, made].slice(-MAX_TURNS);
    addToMistake(d, [event.move]);
    dropUndone(d);
    return;
  }

  const { base, goal, settlingIn, leadIn, beforeUndo } = d.attempt;
  const turns = [...d.attempt.turns, made];
  d.attempt = { ...d.attempt, turns, did: null };
  if (settlingIn && statesEqual(state, base)) {
    d.attempt = { ...d.attempt, turns: [], leadIn: [...leadIn, ...turns] };
  } else if (statesEqual(state, goal)) {
    finish(d, { from: null, upTo: turns.length });
  } else if (beforeUndo && statesEqual(state, beforeUndo.goal)) {
    // It was no undoing, only an algorithm that passes through that state.
    const all = [...leadIn.slice(beforeUndo.leadIn.length), ...turns];
    d.attempt = { ...beforeUndo, hinted: d.attempt.hinted, turns: all };
    finish(d, { from: null, upTo: all.length });
  } else if (isUndone(d)) {
    startAgain(d, atMs);
  } else if (turns.length >= MAX_TURNS) {
    end(d, "invalid", atMs, { reason: "too-many-turns" });
    begin(d);
  }
}

/** Whether the prompt can be a mistake that leads back to where this one began. */
const maybeMistake = (name: string, { asked, done }: Mistake) => name === inverseCase(asked) || name === done;

const movesOf = (turns: readonly Turn[]) => turns.map(({ event }) => event.move);

/** Whether the turns of the open attempt have just undone the last mistake. */
function isUndone({ mistakes, attempt, chain }: Draft): boolean {
  const last = mistakes.at(-1);
  if (!last || !statesEqual(chain!.state, last.from)) return false;
  return !maybeMistake(attempt!.name, last) || cancelOut([...last.moves, ...movesOf(attempt!.turns)]);
}

/** Turns that are in no mistake, but have to be undone before the last one can be. */
function addToMistake(d: Draft, added: readonly QuarterTurn[]) {
  const last = d.mistakes.at(-1);
  if (!last || added.length === 0) return;
  const moves = [...last.moves, ...added];
  // Nobody undoes that many.
  d.mistakes = moves.length > 2 * MAX_TURNS ? [] : [...d.mistakes.slice(0, -1), { ...last, moves }];
}

/** Forgets the last mistake if the cube is back where it began, though nothing was asked meanwhile. */
function dropUndone(d: Draft) {
  const last = d.mistakes.at(-1);
  if (last && statesEqual(d.chain!.state, last.from)) d.mistakes = d.mistakes.slice(0, -1);
}

/** The last mistake was undone, which says nothing about this prompt. So it counts as shown from now. */
function startAgain(d: Draft, atMs: number) {
  const { turns, leadIn, name, beforeUndo } = d.attempt!;
  const base = d.chain!.state;
  const undone = { atMs, maybeMistake: maybeMistake(name, d.mistakes.at(-1)!) };
  d.mistakes = d.mistakes.slice(0, -1);
  d.attempt = {
    ...d.attempt!,
    ...shownAt(d, atMs),
    base,
    goal: goalFrom(d, base, name),
    turns: [],
    rests: [],
    settlingIn: true,
    leadIn: [...leadIn, ...turns],
    // If two were undone without a rest, the prompt still began before the first.
    beforeUndo: beforeUndo ?? d.attempt!,
    undone,
  };
}

const shownAt = (d: Draft, atMs: number) => ({
  shownAtMs: atMs,
  promptedAt: wallAt(d, atMs),
  limitAt: atMs + (d.settings.timeLimitMs ?? Infinity),
});

/** Hearing the letters is no recall, so it starts after them, or at the first turn if he did not wait. */
function startRecall(d: Draft, prompt: number) {
  if (d.attempt?.number !== prompt) return;
  const { shownAtMs, turns } = d.attempt;
  const heardAt = Math.min(d.now.hostMs, turns[0]?.event.hostMoveMs ?? Infinity);
  d.attempt = { ...d.attempt, ...shownAt(d, Math.max(shownAtMs, heardAt)) };
}

// ---- Judging

const goalFrom = ({ cube, settings }: Draft, state: CubeState, name: string): CubeState =>
  state.applyTransformation(pairTarget(cube, pairOfCase(name), settings.hold));

/** Since the start of the attempt: a case, "other", or null if nothing has changed. */
function whatWasDone({ cube, settings, chain, attempt }: Draft): string | null {
  const { base, name } = attempt!;
  if (statesEqual(base, chain!.state)) return null;
  const pair = pairBetween(cube, base, chain!.state, pairOfCase(name).buffer, settings.hold);
  return pair ? caseOf(pair) : "other";
}

const isPair = (did: string | null): did is string => did !== null && did !== "other";

interface Match {
  /** The turn where the accepted part begins. Null if that is the whole attempt. */
  from: number | null;
  /** How many turns there are up to the end of it. */
  upTo: number;
}

/** Whether the state is the pair done from a resting state, preferring the latest. */
function recovery({ chain, attempt }: Draft): Match | null {
  const { base, rests, turns } = attempt!;
  const { state } = chain!;
  let from = rests.length - 1;
  while (from >= 0 && !(rests[from].after < turns.length && statesEqual(rests[from].goal, state))) from--;
  if (from < 0) return null;
  // Back where it was before: something was undone, and that is not doing the pair.
  if ([base, ...rests.slice(0, from).map((r) => r.state)].some((before) => statesEqual(before, state))) return null;
  let { state: at, after: upTo } = rests[from];
  while (!statesEqual(at, rests[from].goal)) at = applyMove(at, turns[upTo++].event.move);
  return { from: rests[from].after, upTo };
}

/** The pair was done. The state is right, even if some turns came after it and cancelled out. */
function finish(d: Draft, { from, upTo }: Match) {
  const { name, turns } = d.attempt!;
  const after = turns.slice(upTo);
  d.attempt = { ...d.attempt!, turns: turns.slice(0, upTo) };
  end(d, "correct", turns[upTo - 1].atMs, { done: name, recoveredFrom: from });
  d.loose = after;
  begin(d, from === null);
}

/** Prompts the next case from the state now, or waits until that is known. */
function begin(d: Draft, settlingIn = false) {
  d.phase = "waiting";
  if (isAllAsked(d)) {
    stopIfOver(d);
    return;
  }
  if (!d.chain || d.awaitingSince !== null) return;
  const { name, hinted } = nextCase(d);
  const base = d.chain.state;
  dropUndone(d);
  d.phase = "running";
  d.prompts += 1;
  d.attempt = {
    number: d.prompts,
    name,
    ...shownAt(d, Math.max(d.now.hostMs, d.clockMs)),
    base,
    goal: goalFrom(d, base, name),
    turns: [],
    rests: [],
    settlingIn,
    leadIn: d.loose,
    hinted,
    did: null,
    asked: false,
    beforeUndo: null,
    undone: null,
  };
  d.loose = [];
}

/** Whether this attempt takes its pair off the list. */
const isDone = (once: Once | null, record: AttemptRecord) => (once === "asked" ? verdictOf(record) !== null : isRight(record));

/** The cases to ask, leaving out those that only wait to be confirmed. */
function stillLeft({ once, left, pending }: Session | Draft): readonly string[] {
  if (!left || pending.length === 0) return left ?? [];
  const done = new Set(pending.filter(({ record }) => isDone(once, record)).map(({ record }) => record.case));
  return left.filter((name) => !done.has(name));
}

const isAllAsked = (s: Session | Draft): boolean => s.left !== null && s.retry === null && s.putOff === null && stillLeft(s).length === 0;

/** Every pair was asked. Any of them can still come back until its attempt is settled. */
function stopIfOver(d: Draft) {
  if (d.phase === "waiting" && d.pending.length === 0 && isAllAsked(d)) d.phase = "stopped";
}

function nextCase(d: Draft): Asked {
  const { retry, putOff } = d;
  d.retry = null;
  if (retry) return retry;
  d.putOff = null;
  if (putOff) {
    d.chooser = { ...d.chooser, count: d.chooser.count + 1 };
    return putOff;
  }
  const { name, chooser } = d.left ? chooseFrom(d.chooser, stillLeft(d), d.settings) : choose(d.chooser, d.settings);
  d.chooser = chooser;
  return { name, hinted: false };
}

/** Closes the open attempt without a record, because nothing was turned. The next one gets its `leadIn`. */
function drop(d: Draft) {
  d.loose = d.attempt!.leadIn;
  d.attempt = null;
}

/** How many of the first turns led back to where they began. */
function putBackIn(base: CubeState, turns: readonly Turn[]): number {
  let state = base;
  let count = 0;
  turns.forEach(({ event }, i) => {
    state = applyMove(state, event.move);
    if (statesEqual(state, base)) count = i + 1;
  });
  return count;
}

interface How {
  done?: string | null;
  recoveredFrom?: number | null;
  reason?: InvalidReason;
}

/** Closes the open attempt, and asks the cube to confirm it unless it is invalid. Call `begin` or set the phase after it. */
function end(d: Draft, outcome: AttemptRecord["outcome"], atMs: number, how: How) {
  const { clockToleranceMs } = d.settings;
  const { number, name, shownAtMs, promptedAt, base, turns: all, hinted } = d.attempt!;
  const { done = null, recoveredFrom = null, reason = null } = how;
  const didCase = (outcome === "correct" || outcome === "incorrect") && isPair(done);
  // A recovered one says itself where the pair began.
  const putBack = didCase && recoveredFrom === null ? putBackIn(base, all) : 0;
  const turns = all.slice(putBack);
  const leadIn = [...d.attempt!.leadIn, ...all.slice(0, putBack)];
  const events = turns.map(({ event }) => event);
  const { moveMs, moveTiming, spanMs } = timeMoves(events, clockToleranceMs);
  const first = turns.length > 0 ? { hostMoveMs: events[0].hostMoveMs, processedMs: turns[0].processedMs } : null;
  const attempt: Ended = {
    number,
    putBack,
    record: {
      number,
      case: name,
      algorithmId: d.algorithmIds.get(name)!,
      promptedAt,
      endedAt: wallAt(d, atMs),
      outcome,
      invalidReason: reason,
      recovered: recoveredFrom !== null,
      recoveredFrom,
      hinted,
      ...timeRecall(shownAtMs, first, clockToleranceMs),
      executionMs: didCase ? spanMs : null,
      done,
      leadIn: movesOf(leadIn).slice(-MAX_TURNS),
      moves: movesOf(turns),
      moveMs,
      moveTiming,
      startFacelets: toFacelets(base),
    },
  };
  d.attempt = null;
  // If a pause or a break ends one before anything was turned, the one before is still the last that was done.
  if (outcome !== "invalid" || turns.length > 0) d.last = attempt;
  d.pending = [...d.pending, attempt];
  d.outputs.push({ type: "ended", attempt });
  if (outcome === "correct") d.mistakes = [];
  else if (outcome === "incorrect") d.mistakes = [...d.mistakes, { asked: name, done, from: base, moves: movesOf(all) }].slice(-MAX_MISTAKES);
  else addToMistake(d, movesOf(all));
  if (outcome === "invalid") return;
  d.chooser = noteResult(d.chooser, name, wasMissed(attempt.record), d.settings);
  ask(d);
}

const wasMissed = ({ outcome, hinted }: AttemptRecord) => outcome !== "correct" || hinted;

/** `problem` is null if the cube confirmed everything so far. */
function settle(d: Draft, problem: "state-corrected" | "unconfirmed" | null) {
  const done = new Set<string>();
  const gone = new Set<string>();
  for (const ended of d.pending) {
    const attempt = problem ? withoutProof(ended, problem) : ended;
    const { record } = attempt;
    if (!wasMissed(record)) done.add(record.case);
    // Missed again since.
    else if (record.outcome !== "invalid") done.delete(record.case);
    if (isDone(d.once, record)) gone.add(record.case);
    if (d.last === ended) d.last = attempt;
    d.outputs.push({ type: "settled", attempt });
  }
  d.pending = [];
  if (done.size > 0) d.chooser = forget(d.chooser, done);
  if (d.left && gone.size > 0) d.left = d.left.filter((name) => !gone.has(name));
  stopIfOver(d);
}

/** What can still be said of an attempt if the cube never confirmed its state. */
function withoutProof(ended: Ended, invalidReason: InvalidReason): Ended {
  const { record } = ended;
  if (record.outcome === "invalid") return ended;
  // The user skipped, or time ran out, whatever the state was.
  if (record.outcome === "skipped" || record.outcome === "timeout") return { ...ended, record: { ...record, done: null } };
  const unknown = { outcome: "invalid", invalidReason, recovered: false, recoveredFrom: null, executionMs: null, done: null } as const;
  return { ...ended, record: { ...record, ...unknown } };
}

// ---- The user

function act(d: Draft, action: Action) {
  const { phase } = d;
  if (action.type === "resume" && d.queued?.type === "pause") {
    d.queued = null;
    return;
  }
  if (action.type === "start" || action.type === "resume") {
    if (phase !== (action.type === "start" ? "idle" : "paused")) return;
    d.idle = 0;
    // Turns before the start belong to nothing.
    if (action.type === "start") d.loose = [];
    d.phase = "waiting";
    if (d.chain || isAllAsked(d)) begin(d);
    else join(d);
    return;
  }
  const about = action.type === "pause" || action.type === "stop" ? null : action.prompt;
  const isShown = () => about === null || (d.phase === "running" && d.attempt!.number === about);
  if (!isShown()) return;
  d.idle = 0;
  if (d.attempt && d.awaitingSince !== null) {
    // It may be done already.
    const waiting = d.queued?.type;
    if (waiting !== "stop" && (waiting !== "pause" || action.type === "stop")) d.queued = action;
    return;
  }
  const match = d.attempt && !d.judged ? recovery(d) : null;
  // The pause only makes sure that nothing more is turned, and the user is doing something else.
  if (match && !isPair(whatWasDone(d))) finish(d, match);
  if (!isShown()) return;

  switch (action.type) {
    case "show-algorithm":
      d.attempt = { ...d.attempt!, hinted: true };
      return;
    case "skip":
      // Here it means "don't know".
      if (d.once === "asked") {
        const { number, hinted } = d.attempt!;
        if (!hinted) d.notShown = number;
        d.attempt = { ...d.attempt!, hinted: true };
      }
      end(d, "skipped", d.clockMs, { done: whatWasDone(d) });
      begin(d);
      return;
    case "retry":
      retry(d);
      return;
    case "retry-last":
      if (canRetryLast(d)) retryLast(d);
      return;
    default:
      halt(d, action.type);
  }
}

function runQueued(d: Draft) {
  const { queued } = d;
  if (!queued || d.awaitingSince !== null) return;
  d.queued = null;
  act(d, queued);
}

function retry(d: Draft) {
  const { name, hinted, turns } = d.attempt!;
  const done = whatWasDone(d);
  if (turns.length > 0) end(d, done ? "incorrect" : "skipped", d.clockMs, { done });
  else drop(d);
  d.retry = { name, hinted };
  begin(d);
}

const canRetryLast = ({ attempt, last }: Session): boolean =>
  attempt !== null && last !== null && last.record.outcome !== "correct" && last.record.case !== attempt.name;

function retryLast(d: Draft) {
  const { turns, name, hinted } = d.attempt!;
  const { number, case: last, hinted: lastHinted } = d.last!.record;
  if (turns.length > 0) end(d, "skipped", d.clockMs, { done: whatWasDone(d) });
  else {
    drop(d);
    // Not answered, so it comes after this one, and only counts as chosen then.
    d.putOff = { name, hinted };
    d.chooser = { ...d.chooser, count: d.chooser.count - 1 };
  }
  d.retry = { name: last, hinted: lastHinted && number !== d.notShown };
  begin(d);
}

function halt(d: Draft, action: "pause" | "stop") {
  const { phase, attempt, clockMs } = d;
  if (phase === "stopped" || (action === "pause" ? phase !== "running" && phase !== "waiting" : phase === "idle")) return;
  // Turns that were left out must be saved with something, and there may be no next attempt.
  if (attempt && (attempt.turns.length > 0 || attempt.leadIn.length > 0)) end(d, "invalid", clockMs, { reason: action === "pause" ? "paused" : "stopped" });
  else if (attempt) drop(d);
  d.phase = action === "pause" ? "paused" : "stopped";
  d.closeAt = clockMs + d.settings.confirmMs;
  // Unless it was asked for in this very call.
  if (d.pending.length > 0 && !d.outputs.some(({ type }) => type === "request-facelets")) ask(d);
}
