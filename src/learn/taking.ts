/**
 * Takes down one algorithm done on the cube. No screens, storage, Bluetooth, timers or
 * clocks: it is driven only by its inputs, and the same inputs always give the same result.
 *
 *     let taking = createTaking({ tracking });
 *     const { taking: next, outputs } = step(taking, input);
 *
 * Pass every device event with the tracking that `track` gave for it, in order, from when
 * this is created, even while the phase is "off". Also pass the user's actions, a "tick"
 * at `nextCallAt(taking)`, and "slept" after `afterPause`. A late tick is fine. Draw `viewOf`.
 *
 * The turns are whatever `movesBetween` gives between two states sent by the cube, and
 * only if it says "complete". The danger is a state that is older than it seems: turns
 * after it that have not been reported would be left out, with nothing to show for it.
 * So each of the two states must be sent after its button was pressed:
 * - A request has at most one answer. If n requests were still open when the button was
 *   pressed, only the n+1st answer after it is certain to be new enough.
 * - An answer the same as one from before the button may be that one, repeated. It is not
 *   counted the first time.
 * - A state that no open request explains is no answer. A cube that was seen to send one
 *   may do so again, so from then on one more answer is needed.
 * - A turn while waiting for the second state starts the count again.
 * - An answer more than `forgetMs` late is not expected.
 *
 * So it has to know of every request. Asking for one is not sending it: whoever sends may
 * hold it back, or make one of several. Report each with "request-sent" when it is really
 * sent, whoever wanted it. If one is not reported, its answer is not counted.
 *
 * He must not turn between pressing start and "doing", because those turns would be left
 * out. To notice even one that got lost, it starts only if the tracking is in sync, and
 * goes on only if the cube is then still in that state. Otherwise he has to start again.
 */
import type { Hold } from "../algs/hold";
import type { QuarterTurn } from "../cube/moves";
import type { CubeState } from "../cube/state";
import { movesBetween, type Tracking } from "../device/tracker";
import type { DeviceEvent, FaceletsEvent, MoveEvent } from "../device/types";

/** Guesses until they are measured on a real cube. */
export interface TakingSettings {
  /** How long to wait for an answer before asking again, for each request that is probably on its way. */
  answerMs: number;
  /** After this, a request is probably lost. It may still be answered: see `forgetMs`. */
  lostMs: number;
  /** The most that he waits after a button. */
  waitMs: number;
  /** How many answers in a row may settle nothing. */
  tries: number;
  /** How long to wait for turns that the cube says it made but has not reported. */
  lateTurnsMs: number;
  /**
   * How often to ask meanwhile. The Gen3 and Gen4 drivers fetch a lost last turn only when
   * a state arrives over 500 ms after the last turn that did.
   */
  lateAskMs: number;
  /** After a turn that follows "done", how long to wait for another before asking. */
  restMs: number;
  /** A request is no longer expected to be answered after this. */
  forgetMs: number;
}

export const DEFAULT_TAKING: TakingSettings = {
  answerMs: 1000, lostMs: 3000, waitMs: 10_000, tries: 4, lateTurnsMs: 2000, lateAskMs: 600, restMs: 200, forgetMs: 10_000,
};

/**
 * - "starting": waiting for the cube's state. He must not turn yet.
 * - "doing": he does the algorithm now.
 * - "finishing": waiting for the cube's state after the last turn.
 * - "taken": `take` has the turns.
 * - "failed": `failure` says why. He has to do it again.
 */
export type TakingPhase = "off" | "starting" | "doing" | "finishing" | "taken" | "failed";

export type FailureReason =
  | "not-synced"
  | "no-serials"
  | "disconnected"
  | "asleep"
  | "lost-track"
  | "no-answer"
  | "too-slow"
  | "unsettled"
  | "turned-early"
  | "turns-missing"
  | "states-disagree"
  | "too-long";

/** Plain English, for the screen. */
export const FAILURES: Readonly<Record<FailureReason, string>> = {
  "not-synced": "The state of the cube is not known yet. Keep it still for a moment, then try again.",
  "no-serials": "This cube does not number its turns, so a missed one could go unseen. Algorithms cannot be added with it.",
  disconnected: "The cube is not connected. Connect it, then do the algorithm again.",
  asleep: "The page was asleep, so turns may be missing. Do the algorithm again.",
  "lost-track": "The app lost track of the cube for a moment, so turns may be missing. Keep it still, then start again.",
  "no-answer": "The cube did not answer. Check that it is awake and close by, then do the algorithm again.",
  "too-slow": "Checking the cube took too long. Keep it still and close by, then do the algorithm again.",
  unsettled: "The cube's answers did not settle. Keep it still after the last turn, and do the algorithm again.",
  "turned-early": "The cube counted a turn before this was ready. Keep it still until you are told to go.",
  "turns-missing": "Some turns may be missing. Do the algorithm again.",
  "states-disagree": "The turns do not match the cube's own state. Do the algorithm again.",
  "too-long": "That was too many turns for one algorithm. Do it again.",
};

/** One algorithm, exactly as it was done. Only `step` should make one. */
export interface Take {
  /** The original events, each once and in the order they were done. Never empty. */
  readonly moves: readonly MoveEvent[];
  readonly start: CubeState;
  readonly end: CubeState;
  /** How he held the cube, as given with "start" or "again". */
  readonly hold: Hold;
}

export type TakingInput =
  /** `tracking` is what `track` gave for this event. */
  | { type: "cube"; nowMs: number; event: DeviceEvent; tracking: Tracking }
  /** `nowMs` is `performance.now()`, the clock of `hostReceivedMs`. */
  | { type: "tick"; nowMs: number }
  /** "requestFacelets" is being sent to the cube, for this or for anything else. It never leads to an output. */
  | { type: "request-sent"; nowMs: number }
  /** The page was asleep. `tracking` is what `afterPause` gave. */
  | { type: "slept"; nowMs: number; tracking: Tracking }
  /**
   * "again" also gives up an attempt that is going on. Neither does anything while the
   * phase is "taken", unless `discard` says that the take may go.
   */
  | {
      type: "start" | "again";
      nowMs: number;
      /** From the settings, now. */
      hold: Hold;
      discard?: boolean;
      /**
       * How many requests may still be answered. Null if every one since this was created
       * has been reported, as during an attempt.
       */
      openRequests: number | null;
    }
  | { type: "done" | "cancel"; nowMs: number };

/** Ask the cube for its state as soon as possible. Asking again before it is sent adds nothing. */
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
  /** New enough answers that settled nothing. */
  readonly useless: number;
  /** When to ask again. */
  readonly askAt: number;
  /** When to give up on late turns. */
  readonly lateAt: number | null;
  /** When to give up altogether. */
  readonly until: number;
  /** Whether the cube has sent any state since he pressed the button. */
  readonly heard: boolean;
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
  /** When those that are probably on their way were sent. Only for deciding when to ask. */
  readonly flying: readonly number[];
  /** The latest snapshots, to recognise one that is repeated. */
  readonly heard: readonly string[];
  /** It sent one that no request explains. */
  readonly unasked: boolean;
  /** Null unless "starting" or "finishing". */
  readonly wait: Wait | null;
  /** The tracking when he pressed start. */
  readonly pressed: Tracking | null;
  /** Where the algorithm starts. */
  readonly from: Tracking | null;
  /** Where it ends. */
  readonly to: Tracking | null;
  readonly hold: Hold | null;
  /** The turns when they were last known without a gap. */
  readonly seen: readonly MoveEvent[];
  /** Whether any turn has arrived since the word to go. */
  readonly turned: boolean;
  /** He pressed done before that. */
  readonly tooSoon: boolean;
  readonly take: Take | null;
}

export interface TakingView {
  phase: TakingPhase;
  /** Null unless "failed". */
  failure: { reason: FailureReason; message: string } | null;
  /**
   * By colour, as far as is known: those before a gap stay while something is missing.
   * Only for showing progress. Save nothing but `take`.
   */
  turns: QuarterTurn[];
  /** He pressed done, but no turn has arrived. The phase is "doing" again, so he can just go on. */
  tooSoon: boolean;
  /** Null unless "taken". */
  take: Take | null;
  /** The cube has turned since the end of `take`, or may have. Those turns are not part of it. */
  turnedSince: boolean;
}

const HEARD_KEPT = 8;

export interface TakingOptions {
  /** The tracking so far, or null if there is no cube yet. */
  tracking: Tracking | null;
  /** Whether the cube is connected now. If left out, it is taken to be once the tracking has seen an event. */
  connected?: boolean;
  /** Requests for the cube's state that have been sent and not answered. */
  openRequests?: number;
  nowMs?: number;
  settings?: Partial<TakingSettings>;
}

const NO_ATTEMPT = { failure: null, wait: null, pressed: null, from: null, to: null, hold: null, seen: [], turned: false, tooSoon: false, take: null };

const openSince = (atMs: number, count: number): OpenRequest[] => Array.from({ length: count }, () => ({ atMs, open: true }));

export function createTaking({ tracking, connected, openRequests = 0, nowMs = 0, settings }: TakingOptions): Taking {
  return {
    settings: { ...DEFAULT_TAKING, ...settings },
    phase: "off",
    tracking,
    offline: !(connected ?? (tracking !== null && tracking.reason !== null)),
    requests: openSince(nowMs, openRequests),
    flying: [],
    heard: [],
    unasked: false,
    ...NO_ATTEMPT,
  };
}

/** When to send the next "tick". It can be in the past. Null if there is nothing to wait for. */
export function nextCallAt({ wait }: Taking): number | null {
  return wait && Math.min(wait.askAt, wait.lateAt ?? Infinity, wait.until);
}

export function viewOf({ phase, failure, to, seen, tooSoon, tracking, take }: Taking): TakingView {
  const since = to && tracking ? movesBetween(to, tracking) : null;
  return {
    phase,
    failure: failure && { reason: failure, message: FAILURES[failure] },
    turns: (take?.moves ?? seen).map(({ move }) => move),
    tooSoon,
    take,
    turnedSince: since !== null && (since.status === "incomplete" || since.moves.length > 0),
  };
}

/** A copy that one `step` works on. The values in it are still never changed. */
type Draft = { -readonly [K in keyof Taking]: Taking[K] } & { nowMs: number; outputs: TakingOutput[] };

const isActive = ({ phase }: Pick<Taking, "phase">) => phase === "starting" || phase === "doing" || phase === "finishing";

export function step(taking: Taking, input: TakingInput): { taking: Taking; outputs: TakingOutput[] } {
  const d: Draft = { ...taking, nowMs: input.nowMs, outputs: [] };
  switch (input.type) {
    case "cube":
      onCube(d, input.event, input.tracking);
      break;
    case "tick":
      break;
    case "request-sent":
      onSent(d);
      break;
    case "slept":
      d.tracking = input.tracking;
      if (isActive(d)) fail(d, "asleep");
      break;
    case "start":
    case "again":
      if (input.type === "start" ? isActive(d) : d.phase === "off") break;
      if (d.phase === "taken" && !input.discard) break;
      if (input.openRequests !== null) {
        // Those from before may be among these. If not, one more answer each is enough.
        d.requests = [...d.requests.map((request) => ({ ...request, open: false })), ...openSince(d.nowMs, input.openRequests)];
      }
      begin(d, input.hold);
      break;
    case "done":
      if (d.phase !== "doing") break;
      d.phase = "finishing";
      waitFrom(d, d.nowMs);
      break;
    case "cancel":
      leave(d, "off");
  }
  // Not then, because whoever sends it cannot be asked for another meanwhile.
  if (input.type !== "request-sent") onTime(d);
  const { nowMs: _, outputs, ...next } = d;
  return { taking: next, outputs };
}

function leave(d: Draft, phase: TakingPhase) {
  Object.assign(d, { ...NO_ATTEMPT, phase });
}

function fail(d: Draft, reason: FailureReason) {
  leave(d, "failed");
  d.failure = reason;
}

function begin(d: Draft, hold: Hold) {
  leave(d, "starting");
  const { tracking } = d;
  if (d.offline) return fail(d, "disconnected");
  if (tracking?.status !== "synced") {
    // Without a state to compare with, a turn before "doing" that got lost would not show.
    ask(d);
    return fail(d, "not-synced");
  }
  if (tracking.serial === null) return fail(d, "no-serials");
  d.pressed = tracking;
  d.hold = { ...hold };
  waitFrom(d, d.nowMs);
}

// ---- Asking the cube for its state

/** From now on, only a state that the cube sends after this moment will do. */
function waitFrom(d: Draft, askAt: number) {
  const { nowMs, settings } = d;
  d.requests = d.requests.filter(({ atMs }) => atMs > nowMs - settings.forgetMs);
  d.wait = {
    stale: d.requests.length, repeats: d.heard, answers: 0, asked: false, useless: 0, askAt, lateAt: null,
    until: d.wait?.until ?? nowMs + settings.waitMs, heard: d.wait?.heard ?? false,
  };
}

function ask(d: Draft) {
  d.outputs.push({ type: "request-facelets" });
}

const flying = ({ flying: sent, nowMs, settings }: Draft) => sent.filter((atMs) => atMs > nowMs - settings.lostMs);

/** A slow cube gets slower if it is asked too often. */
const askAgainAt = (d: Draft, lateAt: number | null) =>
  d.nowMs + (lateAt === null ? d.settings.answerMs * Math.max(1, flying(d).length) : d.settings.lateAskMs);

function onSent(d: Draft) {
  d.requests = [...d.requests, { atMs: d.nowMs, open: true }];
  d.flying = [...flying(d), d.nowMs];
  if (d.wait) d.wait = { ...d.wait, asked: true, askAt: askAgainAt(d, d.wait.lateAt) };
}

function onTime(d: Draft) {
  const { wait, nowMs } = d;
  if (!wait) return;
  if (wait.lateAt !== null && nowMs >= wait.lateAt) return fail(d, "turns-missing");
  if (nowMs >= wait.until) return fail(d, wait.heard ? "too-slow" : "no-answer");
  if (nowMs < wait.askAt) return;
  ask(d);
  d.wait = { ...wait, askAt: askAgainAt(d, wait.lateAt) };
}

/** Counts a snapshot from the cube. */
function hear(d: Draft, { facelets, deviceSerial }: FaceletsEvent) {
  const key = `${deviceSerial} ${facelets}`;
  const isRepeat = d.wait?.repeats.includes(key) ?? false;
  d.heard = [...d.heard.filter((other) => other !== key), key].slice(-HEARD_KEPT);

  d.flying = flying(d).slice(1);
  if (d.wait) d.wait = { ...d.wait, heard: true };
  const oldest = d.requests.findIndex(({ open }) => open);
  if (oldest < 0) {
    // It may still be the answer to a request that a repeat seemed to answer. Otherwise nobody
    // asked for it, but between attempts not every request has to be reported.
    if (d.requests.length === 0 && isActive(d)) d.unasked = true;
    d.requests = d.requests.slice(1);
    return;
  }
  if (isRepeat) d.requests = d.requests.map((request, i) => (i === oldest ? { ...request, open: false } : request));
  else d.requests = d.requests.filter((_, i) => i !== oldest);

  if (!d.wait) return;
  const { wait } = d;
  d.wait = isRepeat ? { ...wait, repeats: wait.repeats.filter((other) => other !== key) } : { ...wait, answers: wait.answers + 1 };
  // Ask at once if those on their way are not enough.
  if (wait.asked && wait.lateAt === null && answersNeeded(d) > d.flying.length) d.wait = { ...d.wait, askAt: d.nowMs };
}

const answersNeeded = ({ wait, unasked }: Draft) => (wait ? wait.stale + (unasked ? 2 : 1) - wait.answers : Infinity);
const isNewEnough = (d: Draft) => answersNeeded(d) <= 0;

/** The answer was new enough, but does not settle where the cube is. */
function askAgain(d: Draft) {
  const wait = d.wait!;
  if (wait.useless + 1 >= d.settings.tries) return fail(d, "unsettled");
  d.wait = { ...wait, useless: wait.useless + 1, askAt: d.nowMs, lateAt: null };
}

// ---- The cube

function onCube(d: Draft, event: DeviceEvent, tracking: Tracking) {
  d.tracking = tracking;
  if (event.type === "connection") {
    d.offline = event.status !== "connected";
    // An old connection delivers nothing more.
    d.requests = [];
    d.flying = [];
    d.heard = [];
    if (isActive(d)) fail(d, "disconnected");
    return;
  }
  // Other sources are software's own reckoning, so they prove nothing.
  const isAnswer = event.type === "facelets" && event.source === "device";
  if (!isAnswer && event.type !== "move") return;
  if (isAnswer) hear(d, event);
  if (!isActive(d)) return;
  if (event.deviceSerial === null) return fail(d, "no-serials");

  if (d.phase === "starting") onStarting(d, event, tracking);
  else onTurning(d, event, tracking);
}

function onStarting(d: Draft, event: MoveEvent | FaceletsEvent, tracking: Tracking) {
  const since = movesBetween(d.pressed!, tracking);
  if (since.status !== "incomplete") {
    if (since.moves.length > 0) return fail(d, "turned-early");
  } else if (since.reason !== "not-synced") {
    // Such as after a sleep that nobody reported. Then the cube may not have been touched.
    return fail(d, tracking.serial === d.pressed!.serial ? "lost-track" : "turned-early");
  } else if (isCutOff(tracking)) return fail(d, "lost-track");
  if (event.type === "move" || !isNewEnough(d)) return;
  // Nothing has been done since `tracking` itself, so this asks whether the cube sent it.
  if (movesBetween(tracking, tracking).status !== "complete") return askAgain(d);
  d.phase = "doing";
  d.from = tracking;
  d.wait = null;
}

/** The tracker has started afresh, so nothing after this can be joined to what was before. */
const isCutOff = ({ status, missedMoves }: Tracking) => status !== "synced" && missedMoves === null;

function onTurning(d: Draft, event: MoveEvent | FaceletsEvent, tracking: Tracking) {
  const from = d.from!;
  const link = movesBetween(from, tracking);
  const reason = link.status === "incomplete" ? link.reason : null;
  // These cannot come right again, so say so now.
  if (isCutOff(tracking)) return fail(d, "lost-track");
  if (reason === "interrupted") return fail(d, "turns-missing");
  if (reason === "states-disagree" || reason === "too-long") return fail(d, reason);
  if (link.status !== "incomplete") d.seen = link.moves;

  const isFirst = event.type === "move" && !d.turned && (link.status === "incomplete" || link.moves.length > 0);
  if (isFirst) Object.assign(d, { turned: true, tooSoon: false });
  if (d.phase !== "finishing") return;
  // Done was pressed before any turn, so this is the start of the algorithm, not its end.
  if (isFirst) return goOn(d);

  if (isNewEnough(d)) {
    if (link.status === "complete") {
      if (link.moves.length === 0) {
        d.tooSoon = true;
        return goOn(d);
      }
      const take: Take = { moves: link.moves, start: from.state!, end: tracking.state!, hold: d.hold! };
      Object.assign(d, { phase: "taken", wait: null, take, to: tracking });
      return;
    }
    if (reason === "awaiting-moves") {
      const wait = d.wait!;
      if (wait.lateAt === null) d.wait = { ...wait, askAt: d.nowMs + d.settings.lateAskMs, lateAt: d.nowMs + d.settings.lateTurnsMs };
      return;
    }
  }
  // He turned again, or a turn arrived late. Either way the request may have been too early.
  if (event.type === "move") waitFrom(d, d.nowMs + d.settings.restMs);
  else if (isNewEnough(d)) askAgain(d);
}

function goOn(d: Draft) {
  d.phase = "doing";
  d.wait = null;
}
