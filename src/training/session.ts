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
 */
import { pairBetween, pairTarget, type Pair } from "../algs/pairs";
import { applyMove, statesEqual, toFacelets, type CubeState, type KPuzzle } from "../cube/state";
import type { QuarterTurn } from "../cube/moves";
import { movesBetween, type Tracking } from "../device/tracker";
import type { DeviceEvent, MoveEvent } from "../device/types";
import { caseName, pairOfCase } from "./cases";
import { choose, newChooser, noteResult, type Chooser, type Random } from "./choose";
import { settingsProblem, type TrainingSettings } from "./settings";
import { timeMoves, timeRecall, type Timing } from "./timing";

/** Far above any real attempt, and well within what can be saved. */
export const MAX_TURNS = 1000;
/** Resting states remembered in one attempt. The oldest are forgotten first. */
const MAX_RESTS = 50;

export interface Now {
  /** `performance.now()`, the same clock as `hostReceivedMs`. Decides everything. */
  hostMs: number;
  /** `Date.now()`. Only for the dates in an attempt. */
  wallMs: number;
}

export type SessionAction = "start" | "pause" | "resume" | "show-algorithm" | "skip" | "retry" | "stop";

export type SessionInput =
  /** `tracking` is what `track` gave for this event. */
  | { type: "cube"; now: Now; event: DeviceEvent; tracking: Tracking }
  | { type: "tick"; now: Now }
  | { type: SessionAction; now: Now };

export type SessionOutput =
  /** For the screen, at once. It can still turn out to be invalid. */
  | { type: "ended"; attempt: Ended }
  /** The final answer, once for each ended attempt and in the same order. Save this one. */
  | { type: "settled"; attempt: Ended }
  /** Send "requestFacelets" to the cube. */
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
}

/** The fields of a saved `Attempt`, apart from its id and session. */
export interface AttemptRecord {
  /** Such as "UFR>UBL>FDR". */
  case: string;
  algorithmId: string | null;
  promptedAt: string;
  /** For one that was judged, when its last turn was made, not when the pause after it ended. */
  endedAt: string;
  outcome: "correct" | "incorrect" | "skipped" | "timeout" | "invalid";
  recovered: boolean;
  /** The index in `moves` of the first turn of the accepted part. Null unless `recovered`. */
  recoveredFrom: number | null;
  hinted: boolean;
  /** From the prompt to the first turn. */
  recallMs: number | null;
  recallTiming: Timing | null;
  /** From the first turn to the one that finished a case, right or wrong. Otherwise null. */
  executionMs: number | null;
  /** The case that was done, "other" for anything else, or null if nothing was or it is not known. */
  done: string | null;
  moves: QuarterTurn[];
  moveMs: (number | null)[];
  moveTiming: Timing | null;
  startFacelets: string;
}

export type InvalidReason =
  | "sync-lost"
  | "moves-missing"
  | "disconnected"
  /** The cube's own state was not the one we had. */
  | "state-corrected"
  /** The cube never confirmed the state that this was judged from. */
  | "unconfirmed"
  | "too-many-turns"
  | "paused"
  | "stopped";

export interface Ended {
  /** Counts prompts from 1. Some are missing, because a prompt can be dropped unanswered. */
  number: number;
  record: AttemptRecord;
  /** Null unless the outcome is "invalid". */
  invalidReason: InvalidReason | null;
  /** Turns before the first of `moves` that cancelled out. They ended the algorithm before. */
  leadIn: QuarterTurn[];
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
  readonly rested: boolean;
  readonly judged: boolean;
  readonly prompts: number;
  readonly chooser: Chooser;
  readonly retry: { readonly name: string; readonly hinted: boolean } | null;
  /** Ended, but not settled. */
  readonly pending: readonly Ended[];
  /** After stopping: when to give up on `pending`. */
  readonly closeAt: number;
  readonly last: Ended | null;
}

export interface SessionView {
  /** "recall" and "execution" are before and after the first turn. */
  phase: "idle" | "waiting" | "recall" | "execution" | "paused" | "stopped";
  /** "serials": this cube does not number its turns, so a lost one could go unseen. */
  waitingFor: "sync" | "serials" | "late-moves" | null;
  prompt: { number: number; name: string; pair: Pair; algorithmId: string | null; hinted: boolean; shownAtMs: number } | null;
  /** "other" if, after a pause, what was done so far is no pair. The attempt is still open. */
  did: "other" | null;
  /** The last attempt that ended. It changes if that one is found to be invalid. */
  last: Ended | null;
  /** How many attempts are not settled yet. */
  unconfirmed: number;
}

/** Throws if the options make no sense. */
export function createSession({ cube, cases, settings, random, tracking }: SessionOptions): Session {
  const problem = settingsProblem(settings);
  if (problem) throw new Error(problem);
  if (cases.length === 0) throw new Error("There is no case to train.");
  // Finds an impossible pair now, not when it is chosen.
  cases.forEach(({ pair }) => pairTarget(cube, pair, settings.hold));
  const algorithmIds = new Map(cases.map(({ pair, algorithmId }) => [caseName(pair), algorithmId]));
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
    rested: true,
    judged: true,
    prompts: 0,
    chooser: newChooser([...algorithmIds.keys()], random),
    retry: null,
    pending: [],
    closeAt: Infinity,
    last: null,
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
    waitingFor: active && awaitingSince !== null ? "late-moves" : phase !== "waiting" ? null : unnumbered ? "serials" : "sync",
    prompt: attempt && {
      number: attempt.number,
      name: attempt.name,
      pair: pairOfCase(attempt.name),
      algorithmId: algorithmIds.get(attempt.name)!,
      hinted: attempt.hinted,
      shownAtMs: attempt.shownAtMs,
    },
    did: attempt?.did ?? null,
    last,
    unconfirmed: pending.length,
  };
}

/** A copy of the session that one `step` works on. The values in it are still never changed. */
type Draft = { -readonly [K in keyof Session]: Session[K] } & { now: Now; outputs: SessionOutput[] };

export function step(session: Session, input: SessionInput): { session: Session; outputs: SessionOutput[] } {
  if (input.type === "cube" && !["move", "facelets", "connection"].includes(input.event.type)) return { session, outputs: [] };
  const d: Draft = { ...session, now: input.now, outputs: [] };
  if (input.type === "cube") {
    onCube(d, input.event, input.tracking);
  } else {
    // The user meant the prompt on the screen, not one that this call is only now making.
    const { attempt } = d;
    advanceTo(d, d.now.hostMs);
    if (input.type !== "tick") act(d, input.type, attempt?.number === d.attempt?.number);
  }
  const { now: _, outputs, ...next } = d;
  return { session: next, outputs };
}

// ---- Time

const wallAt = ({ now }: Draft, hostMs: number) => new Date(now.wallMs + hostMs - now.hostMs).toISOString();

function nextDeadline(s: Session): { at: number; run: (d: Draft, at: number) => void } | null {
  const { restMs, judgeMs, lateMovesMs } = s.settings;
  if (s.phase === "stopped") return s.pending.length > 0 ? { at: s.closeAt, run: (d) => settle(d, "unconfirmed") } : null;
  if (s.phase !== "running" && s.phase !== "waiting") return null;
  if (s.awaitingSince !== null) return { at: s.awaitingSince + lateMovesMs, run: giveUpWaiting };
  if (!s.attempt) return null;
  const { limitAt } = s.attempt;
  const pause = !s.rested ? { at: s.lastTurnAt + restMs, run: rest } : !s.judged ? { at: s.lastTurnAt + judgeMs, run: judge } : null;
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
  const { turns, rests } = d.attempt!;
  const { state } = d.chain!;
  d.attempt = { ...d.attempt!, settlingIn: false };
  if (turns.length > 0) {
    const goal = goalFrom(d, state, d.attempt.name);
    d.attempt.rests = [...rests, { state, goal, after: turns.length }].slice(-MAX_RESTS);
  }
  // An answer can only be compared if the cube has not turned since, so ask while it is still.
  if (d.pending.length > 0) d.outputs.push({ type: "request-facelets" });
}

function judge(d: Draft) {
  d.judged = true;
  const { turns } = d.attempt!;
  const did = whatWasDone(d);
  if (did !== null && did !== "other") {
    end(d, "incorrect", turns.at(-1)!.atMs, { done: did });
    begin(d);
    return;
  }
  const match = recovery(d);
  if (match) finish(d, match);
  else d.attempt = { ...d.attempt!, did };
}

function timeOut(d: Draft, at: number) {
  const { settings, lastTurnAt } = d;
  // It may be done already, and only waiting for the pause.
  if (at < lastTurnAt + settings.judgeMs && recovery(d)) {
    d.attempt = { ...d.attempt!, limitAt: lastTurnAt + settings.judgeMs };
    return;
  }
  end(d, "timeout", at, { done: whatWasDone(d) });
  begin(d);
}

function giveUpWaiting(d: Draft, at: number) {
  breakChain(d, "moves-missing", at);
  join(d);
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
    turn(d, move, movedAt);
  }
  advanceTo(d, at);
  d.chain = { cursor: tracking, state: tracking.state! };
  if (link.status === "complete") settle(d, null);
  if (d.phase === "waiting") begin(d);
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
}

function turn(d: Draft, event: MoveEvent, atMs: number) {
  const state = applyMove(d.chain!.state, event.move);
  d.chain = { ...d.chain!, state };
  d.lastTurnAt = atMs;
  d.rested = false;
  d.judged = false;
  if (!d.attempt) return;

  const { base, goal, settlingIn, leadIn } = d.attempt;
  const turns = [...d.attempt.turns, { event, atMs, processedMs: d.now.hostMs }];
  d.attempt = { ...d.attempt, turns, did: null };
  if (settlingIn && statesEqual(state, base)) {
    d.attempt = { ...d.attempt, turns: [], leadIn: [...leadIn, ...turns] };
  } else if (statesEqual(state, goal)) {
    finish(d, { from: null, upTo: turns.length });
  } else if (turns.length >= MAX_TURNS) {
    end(d, "invalid", atMs, { reason: "too-many-turns" });
    begin(d);
  }
}

// ---- Judging

const goalFrom = ({ cube, settings }: Draft, state: CubeState, name: string): CubeState =>
  state.applyTransformation(pairTarget(cube, pairOfCase(name), settings.hold));

/** Since the start of the attempt: a case, "other", or null if nothing has changed. */
function whatWasDone({ cube, settings, chain, attempt }: Draft): string | null {
  const { base, name } = attempt!;
  if (statesEqual(base, chain!.state)) return null;
  const pair = pairBetween(cube, base, chain!.state, pairOfCase(name).buffer, settings.hold);
  return pair ? caseName(pair) : "other";
}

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
  d.outputs.push({ type: "request-facelets" });
  begin(d, { settlingIn: from === null, leadIn: after });
}

/** Prompts the next case from the state now, or waits until that is known. */
function begin(d: Draft, { settlingIn = false, leadIn = [] as readonly Turn[] } = {}) {
  d.phase = "waiting";
  if (!d.chain || d.awaitingSince !== null) return;
  let name = d.retry?.name;
  if (name === undefined) ({ name, chooser: d.chooser } = choose(d.chooser, d.settings));
  const base = d.chain.state;
  const shownAtMs = Math.max(d.now.hostMs, d.clockMs);
  d.phase = "running";
  d.prompts += 1;
  d.attempt = {
    number: d.prompts,
    name,
    shownAtMs,
    promptedAt: wallAt(d, shownAtMs),
    limitAt: shownAtMs + (d.settings.timeLimitMs ?? Infinity),
    base,
    goal: goalFrom(d, base, name),
    turns: [],
    rests: [],
    settlingIn,
    leadIn,
    hinted: d.retry?.hinted ?? false,
    did: null,
  };
  d.retry = null;
}

interface How {
  done?: string | null;
  recoveredFrom?: number | null;
  reason?: InvalidReason;
}

/** Closes the open attempt. Call `begin` or set the phase after it. */
function end(d: Draft, outcome: AttemptRecord["outcome"], atMs: number, how: How) {
  const { clockToleranceMs } = d.settings;
  const { number, name, shownAtMs, promptedAt, base, turns, leadIn, hinted } = d.attempt!;
  const { done = null, recoveredFrom = null, reason = null } = how;
  const events = turns.map(({ event }) => event);
  const { moveMs, moveTiming, spanMs } = timeMoves(events, clockToleranceMs);
  const first = turns.length > 0 ? { hostMoveMs: events[0].hostMoveMs, processedMs: turns[0].processedMs } : null;
  const didCase = (outcome === "correct" || outcome === "incorrect") && done !== null && done !== "other";
  const attempt: Ended = {
    number,
    invalidReason: reason,
    leadIn: leadIn.map(({ event }) => event.move),
    record: {
      case: name,
      algorithmId: d.algorithmIds.get(name)!,
      promptedAt,
      endedAt: wallAt(d, atMs),
      outcome,
      recovered: recoveredFrom !== null,
      recoveredFrom,
      hinted,
      ...timeRecall(shownAtMs, first, clockToleranceMs),
      executionMs: didCase ? spanMs : null,
      done,
      moves: events.map(({ move }) => move),
      moveMs,
      moveTiming,
      startFacelets: toFacelets(base),
    },
  };
  d.attempt = null;
  d.last = attempt;
  d.pending = [...d.pending, attempt];
  d.outputs.push({ type: "ended", attempt });
  if (outcome !== "invalid") d.chooser = noteResult(d.chooser, name, outcome !== "correct" || hinted, d.settings);
}

/** `problem` is null if the cube confirmed everything so far. */
function settle(d: Draft, problem: "state-corrected" | "unconfirmed" | null) {
  for (const ended of d.pending) {
    const attempt = problem ? withoutProof(ended, problem) : ended;
    if (d.last === ended) d.last = attempt;
    d.outputs.push({ type: "settled", attempt });
  }
  d.pending = [];
}

/** What can still be said of an attempt if the cube never confirmed its state. */
function withoutProof(ended: Ended, invalidReason: InvalidReason): Ended {
  const { record } = ended;
  if (record.outcome === "invalid") return ended;
  // The user skipped, or time ran out, whatever the state was.
  if (record.outcome === "skipped" || record.outcome === "timeout") return { ...ended, record: { ...record, done: null } };
  const unknown = { outcome: "invalid", recovered: false, recoveredFrom: null, executionMs: null, done: null } as const;
  return { ...ended, invalidReason, record: { ...record, ...unknown } };
}

// ---- The user

/** `seen` is false if the prompt changed during this very call. */
function act(d: Draft, action: SessionAction, seen: boolean) {
  const { phase, attempt, clockMs } = d;
  const open = phase === "running" && seen;
  switch (action) {
    case "start":
    case "resume":
      if (phase !== (action === "start" ? "idle" : "paused")) return;
      d.phase = "waiting";
      if (d.chain) begin(d);
      else join(d);
      return;
    case "show-algorithm":
      if (open) d.attempt = { ...attempt!, hinted: true };
      return;
    case "skip":
      if (!open) return;
      end(d, "skipped", clockMs, { done: whatWasDone(d) });
      begin(d);
      return;
    case "retry": {
      if (!open) return;
      const done = whatWasDone(d);
      if (attempt!.turns.length > 0) end(d, done ? "incorrect" : "skipped", clockMs, { done });
      d.retry = { name: attempt!.name, hinted: attempt!.hinted };
      begin(d);
      return;
    }
    case "pause":
    case "stop":
      if (phase === "stopped" || (action === "pause" ? phase !== "running" && phase !== "waiting" : phase === "idle")) return;
      if (attempt && attempt.turns.length > 0) end(d, "invalid", clockMs, { reason: action === "pause" ? "paused" : "stopped" });
      d.attempt = null;
      d.phase = action === "pause" ? "paused" : "stopped";
      d.closeAt = clockMs + d.settings.confirmMs;
      if (d.pending.length > 0) d.outputs.push({ type: "request-facelets" });
  }
}
