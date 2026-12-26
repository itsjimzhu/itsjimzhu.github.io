/**
 * Takes down one algorithm done on the cube. No screens, storage, Bluetooth, timers or
 * clocks: it is driven only by its inputs, and the same inputs always give the same result.
 *
 *     let taking = createTaking({ tracking });
 *     const { taking: next, outputs } = step(taking, input);
 *
 * Pass every device event with the tracking that `track` gave for it, in order, from when
 * this is created, even while the phase is "off". Also pass the user's actions, and a
 * "tick" at `nextCallAt(taking)`. A late tick is fine. Draw `viewOf`.
 *
 * The turns are whatever `movesBetween` gives between two states sent by the cube, and
 * only if it says "complete". The danger is a state that is older than it seems: turns
 * after it that have not been reported would be left out, with nothing to show for it.
 * So each of the two states must be sent after its button was pressed:
 * - A request has at most one answer. If n requests were still open when the button was
 *   pressed, only the n+1st answer after it is certain to be new enough.
 * - An answer the same as one from before the button may be that one, repeated. It is not
 *   counted the first time.
 * - A turn while waiting for the second state starts the count again.
 * - An answer more than `forgetMs` late is not expected. The page must report requests
 *   made by anything else, with `openRequests` and "other-request".
 *
 * He must not turn between pressing start and "doing", because those turns would be left
 * out. If it seems that he did, he is asked to start again.
 */
import type { QuarterTurn } from "../cube/moves";
import type { CubeState } from "../cube/state";
import { movesBetween, type Tracking } from "../device/tracker";
import type { DeviceEvent, FaceletsEvent, MoveEvent } from "../device/types";

/** Guesses until they are measured on a real cube. */
export interface TakingSettings {
  /** How long to wait for an answer before asking again. */
  answerMs: number;
  /** How many requests in a row may go unanswered, or give an answer that settles nothing. */
  tries: number;
  /** How long to wait for turns that the cube says it made but has not reported. */
  lateTurnsMs: number;
  /** After a turn that follows "done", how long to wait for another before asking. */
  restMs: number;
  /** A request is no longer expected to be answered after this. */
  forgetMs: number;
}

export const DEFAULT_TAKING: TakingSettings = { answerMs: 1000, tries: 4, lateTurnsMs: 2000, restMs: 200, forgetMs: 10_000 };

/**
 * - "starting": waiting for the cube's state. He must not turn yet.
 * - "doing": he does the algorithm now.
 * - "finishing": waiting for the cube's state after the last turn.
 * - "taken": `take` has the turns.
 * - "failed": `failure` says why. He has to do it again.
 */
export type TakingPhase = "off" | "starting" | "doing" | "finishing" | "taken" | "failed";

export type FailureReason =
  | "no-serials"
  | "disconnected"
  | "no-answer"
  | "unsettled"
  | "turned-early"
  | "turns-missing"
  | "states-disagree"
  | "too-long";

/** Plain English, for the screen. */
export const FAILURES: Readonly<Record<FailureReason, string>> = {
  "no-serials": "This cube does not number its turns, so a missed one could go unseen. Algorithms cannot be added with it.",
  disconnected: "The cube is not connected. Connect it, then do the algorithm again.",
  "no-answer": "The cube did not answer. Check that it is awake and close by, then do the algorithm again.",
  unsettled: "The cube's answers did not settle. Keep it still after the last turn, and do the algorithm again.",
  "turned-early": "The cube turned before this was ready, or an earlier turn arrived late. Keep it still until you are told to go.",
  "turns-missing": "Some turns did not arrive, so this may not be all of it. Do the algorithm again.",
  "states-disagree": "The turns do not match the cube's own state. Do the algorithm again.",
  "too-long": "That was too many turns for one algorithm. Do it again.",
};

/** One algorithm, exactly as it was done. Only `step` should make one. */
export interface Take {
  /** The original events, each once and in the order they were done. */
  readonly moves: readonly MoveEvent[];
  readonly start: CubeState;
  readonly end: CubeState;
}

export type TakingAction = "start" | "done" | "again" | "cancel";

export type TakingInput =
  /** `tracking` is what `track` gave for this event. */
  | { type: "cube"; nowMs: number; event: DeviceEvent; tracking: Tracking }
  /** `nowMs` is `performance.now()`, the clock of `hostReceivedMs`. */
  | { type: "tick"; nowMs: number }
  /** Something else sent "requestFacelets". Avoid it while the phase is not "off". */
  | { type: "other-request"; nowMs: number }
  | { type: TakingAction; nowMs: number };

/** Send "requestFacelets" to the cube, now. */
export type TakingOutput = { type: "request-facelets" };

interface OpenRequest {
  atMs: number;
  /** False if it was probably answered, by an answer that could also be a repeat. */
  open: boolean;
}

/** Waiting for a state that the cube sent after a certain moment. */
interface Wait {
  /** Answers that may be to requests from before that moment. */
  readonly stale: number;
  /** Snapshots from before it, which may arrive once more. */
  readonly repeats: readonly string[];
  readonly answers: number;
  /** Whether a request was sent since that moment. */
  readonly asked: boolean;
  /** Requests in a row with no answer. */
  readonly silent: number;
  /** New enough answers that settled nothing. */
  readonly useless: number;
  /** When to ask again. Null while only late turns are awaited. */
  readonly askAt: number | null;
  /** When to give up on late turns. */
  readonly lateAt: number | null;
}

/** Never changes: `step` gives a new one. Read it through `viewOf`. */
export interface Taking {
  readonly settings: TakingSettings;
  readonly phase: TakingPhase;
  readonly failure: FailureReason | null;
  readonly tracking: Tracking | null;
  /** The last connection event was not "connected". The tracking does not say so. */
  readonly offline: boolean;
  readonly requests: readonly OpenRequest[];
  /** The latest snapshots, to recognise one that is repeated. */
  readonly heard: readonly string[];
  /** Null unless "starting" or "finishing". */
  readonly wait: Wait | null;
  /** The tracking when he pressed start, if it was in sync. */
  readonly pressed: Tracking | null;
  /** A turn was reported since he pressed start. */
  readonly moved: boolean;
  /** Where the algorithm starts. */
  readonly from: Tracking | null;
  /** Whether it is certain that nothing was turned between pressing start and `from`. */
  readonly still: boolean;
  /** Where it ends. */
  readonly to: Tracking | null;
  readonly take: Take | null;
}

export interface TakingView {
  phase: TakingPhase;
  /** Null unless "failed". */
  failure: { reason: FailureReason; message: string } | null;
  /** By colour, as far as is known. Only for showing progress: save nothing but `take`. */
  turns: QuarterTurn[];
  /** Null unless "taken". */
  take: Take | null;
  /** The cube has turned since the end of `take`, or may have. Those turns are not part of it. */
  turnedSince: boolean;
}

const HEARD_KEPT = 8;

export interface TakingOptions {
  /** The tracking so far, or null if there is no cube yet. */
  tracking: Tracking | null;
  /** Requests for the cube's state that have been sent and not answered. */
  openRequests?: number;
  nowMs?: number;
  settings?: Partial<TakingSettings>;
}

export function createTaking({ tracking, openRequests = 0, nowMs = 0, settings }: TakingOptions): Taking {
  return {
    settings: { ...DEFAULT_TAKING, ...settings },
    phase: "off",
    failure: null,
    tracking,
    offline: false,
    requests: Array.from({ length: openRequests }, () => ({ atMs: nowMs, open: true })),
    heard: [],
    wait: null,
    pressed: null,
    moved: false,
    from: null,
    still: false,
    to: null,
    take: null,
  };
}

/** When to send the next "tick". It can be in the past. Null if there is nothing to wait for. */
export function nextCallAt({ wait }: Taking): number | null {
  if (!wait) return null;
  return wait.askAt ?? wait.lateAt;
}

export function viewOf({ phase, failure, from, to, tracking, take }: Taking): TakingView {
  let moves: readonly MoveEvent[] = take?.moves ?? [];
  if (from && !take && tracking) {
    const link = movesBetween(from, tracking);
    if (link.status !== "incomplete") moves = link.moves;
  }
  const since = to && tracking ? movesBetween(to, tracking) : null;
  return {
    phase,
    failure: failure && { reason: failure, message: FAILURES[failure] },
    turns: moves.map(({ move }) => move),
    take,
    turnedSince: since !== null && (since.status === "incomplete" || since.moves.length > 0),
  };
}

/** A copy that one `step` works on. The values in it are still never changed. */
type Draft = { -readonly [K in keyof Taking]: Taking[K] } & { nowMs: number; outputs: TakingOutput[] };

export function step(taking: Taking, input: TakingInput): { taking: Taking; outputs: TakingOutput[] } {
  const d: Draft = { ...taking, nowMs: input.nowMs, outputs: [] };
  switch (input.type) {
    case "cube":
      onCube(d, input.event, input.tracking);
      break;
    case "tick":
      break;
    case "other-request":
      d.requests = [...d.requests, { atMs: d.nowMs, open: true }];
      break;
    default:
      act(d, input.type);
  }
  onTime(d);
  const { nowMs: _, outputs, ...next } = d;
  return { taking: next, outputs };
}

// ---- The user

function act(d: Draft, action: TakingAction) {
  const { phase } = d;
  const active = phase === "starting" || phase === "doing" || phase === "finishing";
  switch (action) {
    case "start":
      if (!active) begin(d);
      return;
    case "again":
      if (phase !== "off") begin(d);
      return;
    case "done":
      if (phase !== "doing") return;
      d.phase = "finishing";
      waitFrom(d, d.nowMs);
      return;
    case "cancel":
      leave(d, "off");
  }
}

function leave(d: Draft, phase: TakingPhase) {
  Object.assign(d, { phase, failure: null, wait: null, pressed: null, moved: false, from: null, still: false, to: null, take: null });
}

function fail(d: Draft, reason: FailureReason) {
  leave(d, "failed");
  d.failure = reason;
}

function begin(d: Draft) {
  leave(d, "starting");
  const { tracking } = d;
  if (d.offline) return fail(d, "disconnected");
  if (tracking?.status === "synced") {
    if (tracking.serial === null) return fail(d, "no-serials");
    d.pressed = tracking;
  }
  waitFrom(d, d.nowMs);
}

// ---- Asking the cube for its state

/** From now on, only a state that the cube sends after this moment will do. */
function waitFrom(d: Draft, askAt: number) {
  d.requests = d.requests.filter(({ atMs }) => atMs > d.nowMs - d.settings.forgetMs);
  d.wait = { stale: d.requests.length, repeats: d.heard, answers: 0, asked: false, silent: 0, useless: 0, askAt, lateAt: null };
}

function onTime(d: Draft) {
  const { wait, nowMs, settings } = d;
  if (!wait) return;
  if (wait.askAt !== null) {
    if (nowMs < wait.askAt) return;
    if (wait.silent >= settings.tries) return fail(d, "no-answer");
    d.requests = [...d.requests, { atMs: nowMs, open: true }];
    d.outputs.push({ type: "request-facelets" });
    d.wait = { ...wait, asked: true, silent: wait.silent + 1, askAt: nowMs + settings.answerMs };
  } else if (wait.lateAt !== null && nowMs >= wait.lateAt) {
    fail(d, "turns-missing");
  }
}

/** Counts a snapshot from the cube. */
function hear(d: Draft, { facelets, deviceSerial }: FaceletsEvent) {
  const key = `${deviceSerial} ${facelets}`;
  const isRepeat = d.wait?.repeats.includes(key) ?? false;
  d.heard = [...d.heard.filter((other) => other !== key), key].slice(-HEARD_KEPT);

  const oldest = d.requests.findIndex(({ open }) => open);
  if (isRepeat) d.requests = d.requests.map((request, i) => (i === oldest ? { ...request, open: false } : request));
  else d.requests = d.requests.filter((_, i) => i !== Math.max(oldest, 0));

  if (!d.wait) return;
  const { wait } = d;
  d.wait = isRepeat
    ? { ...wait, silent: 0, repeats: wait.repeats.filter((other) => other !== key) }
    : { ...wait, silent: 0, answers: wait.answers + 1 };
  // If more answers are needed and none is on its way, ask at once.
  if (wait.asked && wait.askAt !== null && !d.requests.some(({ open }) => open)) d.wait = { ...d.wait, askAt: d.nowMs };
}

const isNewEnough = ({ wait }: Draft) => wait !== null && wait.answers > wait.stale;

/** The answer was new enough, but does not settle where the cube is. */
function askAgain(d: Draft) {
  const wait = d.wait!;
  if (wait.useless + 1 >= d.settings.tries) return fail(d, "unsettled");
  d.wait = { ...wait, useless: wait.useless + 1, askAt: d.nowMs, lateAt: null };
}

// ---- The cube

function onCube(d: Draft, event: DeviceEvent, tracking: Tracking) {
  d.tracking = tracking;
  const active = d.phase === "starting" || d.phase === "doing" || d.phase === "finishing";
  if (event.type === "connection") {
    d.offline = event.status !== "connected";
    // An old connection delivers nothing more.
    d.requests = [];
    d.heard = [];
    if (active) fail(d, "disconnected");
    return;
  }
  // Other sources are software's own reckoning, so they prove nothing.
  const isAnswer = event.type === "facelets" && event.source === "device";
  if (!isAnswer && event.type !== "move") return;
  if (isAnswer) hear(d, event);
  if (!active) return;
  if (event.deviceSerial === null) return fail(d, "no-serials");

  if (d.phase === "starting") onStarting(d, event, tracking);
  else onTurning(d, event, tracking);
}

function onStarting(d: Draft, event: MoveEvent | FaceletsEvent, tracking: Tracking) {
  if (event.type === "move") d.moved = true;
  const since = d.pressed && movesBetween(d.pressed, tracking);
  const turned = since && (since.status === "incomplete" ? since.reason === "awaiting-moves" : since.moves.length > 0);
  if (turned) return fail(d, "turned-early");
  if (event.type === "move" || !isNewEnough(d)) return;

  // Nothing has been done since `tracking` itself, so this asks whether the cube sent it.
  if (movesBetween(tracking, tracking).status !== "complete") return askAgain(d);
  d.still = since !== null && since.status !== "incomplete";
  if (!d.still && d.moved) return fail(d, "turned-early");
  d.phase = "doing";
  d.from = tracking;
  d.wait = null;
}

function onTurning(d: Draft, event: MoveEvent | FaceletsEvent, tracking: Tracking) {
  const from = d.from!;
  // It was made before `from`, and nothing shows that he had not pressed start by then.
  if (event.type === "move" && !d.still && ((from.serial! - event.deviceSerial!) & 255) < 64) return fail(d, "turned-early");

  const link = movesBetween(from, tracking);
  const reason = link.status === "incomplete" ? link.reason : null;
  // These cannot come right again, so say so now.
  if (reason === "interrupted") return fail(d, "turns-missing");
  if (reason === "states-disagree" || reason === "too-long") return fail(d, reason);
  if (d.phase !== "finishing") return;

  if (isNewEnough(d)) {
    if (link.status === "complete") {
      const take: Take = { moves: link.moves, start: from.state!, end: tracking.state! };
      Object.assign(d, { phase: "taken", wait: null, take, to: tracking });
      return;
    }
    if (reason === "awaiting-moves") {
      d.wait = { ...d.wait!, askAt: null, lateAt: d.wait!.lateAt ?? d.nowMs + d.settings.lateTurnsMs };
      return;
    }
  }
  // He turned again, or a turn arrived late. Either way the request may have been too early.
  if (event.type === "move") waitFrom(d, d.nowMs + d.settings.restMs);
  else if (isNewEnough(d)) askAgain(d);
}
