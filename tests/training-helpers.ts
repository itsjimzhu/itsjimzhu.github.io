// Shared by the trainer tests. The cube, algorithms and times are all made up.
import { algEffect, stickerGoesTo } from "../src/algs/effect";
import { toFaceTurns } from "../src/algs/faceTurns";
import type { Hold } from "../src/algs/hold";
import { legalPairs, type Pair } from "../src/algs/pairs";
import { sticker, stickerName } from "../src/algs/stickers";
import { FACES, invertMove, type Face, type QuarterTurn } from "../src/cube/moves";
import { applyMove, solvedState, toFacelets, type CubeState, type KPuzzle } from "../src/cube/state";
import { startTracking, track, type Tracking } from "../src/device/tracker";
import type { ConnectionEvent, DeviceEvent } from "../src/device/types";
import { caseOf } from "../src/storage/cases";
import { pairOfCase } from "../src/training/cases";
import { seededRandom } from "../src/training/choose";
import {
  createSession, nextCallAt, step, viewOf,
  type Ended, type Once, type Session, type PromptAction, type SessionControl, type SessionInput, type SessionOutput,
} from "../src/training/session";
import { DEFAULT_SETTINGS, type TrainingSettings } from "../src/training/settings";
import { colourName, cycled, read } from "./algs-helpers";

export const WHITE_GREEN: Hold = { top: "U", front: "F" };
export const undo = (moves: readonly QuarterTurn[]) => [...moves].reverse().map((m) => invertMove(m) as QuarterTurn);

/**
 * One algorithm for every pair of a buffer: moves that bring the pair's three stickers to
 * where a known commutator cycles them, the commutator, and those moves undone.
 */
export function madeUpAlgs(cube: KPuzzle, buffer: "UFR" | "UF"): Map<string, string> {
  const commutator = buffer === "UFR" ? "[R U R', D]" : "[M', U2]";
  const effect = algEffect(cube, read(commutator));
  const kind = sticker(buffer).kind;
  const moved = legalPairs(buffer).map(({ first }) => first).concat(buffer);
  const a = [...new Set(moved)].map(sticker).find((s) => stickerName(stickerGoesTo(effect, s)) !== stickerName(s))!;
  const b = stickerGoesTo(effect, a);
  const moves = FACES.flatMap((face) => [face, `${face}'`, `${face}2`]);
  const effects = moves.map((move) => algEffect(cube, read(move)));
  const start = [a, b, stickerGoesTo(effect, b)].map(stickerName);
  const setups = new Map<string, string[]>([[start.join(">"), []]]);
  for (const [key, setup] of setups) {
    const at = key.split(">").map(sticker);
    moves.forEach((move, i) => {
      const next = at.map((s) => stickerName(stickerGoesTo(effects[i], s))).join(">");
      if (!setups.has(next)) setups.set(next, [invertMove(move as Face), ...setup]);
    });
  }
  return new Map(
    legalPairs(buffer).map((pair) => {
      const setup = setups.get(caseOf(pair))!;
      if (sticker(pair.first).kind !== kind) throw new Error("wrong kind");
      return [caseOf(pair), setup.length ? `[${setup.join(" ")}: ${commutator}]` : commutator];
    }),
  );
}

export const turnsOf = (alg: string, hold: Hold = WHITE_GREEN): QuarterTurn[] => toFaceTurns(read(alg), hold).moves.flat();

/** The state after this pair, worked out by moving colours, without src/algs/. */
export function afterPair(cube: KPuzzle, start: CubeState, { buffer, first, second }: Pair, { top, front }: Hold): CubeState {
  return cycled(cube, start, [buffer, first, second].map((name) => colourName(name, top, front)));
}

export interface RigOptions {
  cases: readonly string[];
  /** The hold is white on top and green in front unless given, as for `turnsOf`. */
  settings?: Partial<TrainingSettings>;
  seed?: number;
  start?: CubeState;
  /** How long the cube takes to answer a request for its state. Null if it never does. */
  answerMs?: number | null;
  algorithmId?: string | null;
  once?: Once | null;
  /** The date and time at 0 on the made-up clock. */
  wall?: number;
}

export const WALL = Date.parse("2026-01-31T09:00:00.000Z");
/** The cube's clock starts elsewhere, so that mixing the two shows. */
export const DEVICE_AHEAD = 500_000;

/** The waits in the trainer's tests are written for this pause, so that they test the rules and not the default. */
export const RIG_JUDGE_MS = 500;

/** A person, a cube with serials, the real tracker and a session, on a made-up clock. */
export class Rig {
  time = 1000;
  truth: CubeState;
  serial = 250;
  seq = 0;
  session: Session;
  tracking: Tracking;
  readonly inputs: SessionInput[] = [];
  readonly outputs: SessionOutput[] = [];
  answerMs: number | null;
  readonly wall: number;
  private due: { at: number; run: () => void }[] = [];

  constructor(readonly cube: KPuzzle, options: RigOptions) {
    this.truth = options.start ?? solvedState(cube);
    this.wall = options.wall ?? WALL;
    this.answerMs = options.answerMs === undefined ? 40 : options.answerMs;
    this.tracking = startTracking(cube);
    this.session = createSession({
      cube,
      cases: options.cases.map((name) => ({ pair: pairOfCase(name), algorithmId: options.algorithmId ?? null })),
      settings: { ...DEFAULT_SETTINGS, hold: WHITE_GREEN, judgeMs: RIG_JUDGE_MS, ...options.settings },
      random: seededRandom(options.seed ?? 1),
      tracking: this.tracking,
      once: options.once,
    });
  }

  /** Connected, in sync and started. */
  static started(cube: KPuzzle, options: RigOptions): Rig {
    const rig = new Rig(cube, options);
    rig.connect();
    rig.snapshot();
    rig.act("start");
    return rig;
  }

  get now() {
    return { hostMs: this.time, wallMs: this.wall + this.time };
  }
  get view() {
    return viewOf(this.session);
  }
  get ended(): Ended[] {
    return this.outputs.flatMap((o) => (o.type === "ended" ? [o.attempt] : []));
  }
  get requests(): number {
    return this.outputs.filter(({ type }) => type === "request-facelets").length;
  }
  get settled(): Ended[] {
    return this.outputs.flatMap((o) => (o.type === "settled" ? [o.attempt] : []));
  }

  input(input: SessionInput) {
    this.inputs.push(input);
    const result = step(this.session, input);
    this.session = result.session;
    this.outputs.push(...result.outputs);
    for (const output of result.outputs) {
      if (output.type === "request-facelets") this.answer();
    }
  }
  /** The cube answers a request for its state. */
  answer() {
    if (this.answerMs !== null) this.later(this.answerMs, () => this.snapshot());
  }
  later(ms: number, run: () => void) {
    this.due.push({ at: this.time + ms, run });
  }
  /** About the prompt on the screen, unless another number is given. */
  act(type: SessionControl | PromptAction, prompt = this.view.prompt?.number ?? 0) {
    this.input({ type, prompt, now: this.now });
  }
  feed(event: DeviceEvent) {
    this.tracking = track(this.tracking, event);
    this.input({ type: "cube", now: this.now, event, tracking: this.tracking });
  }

  base(hostReceivedMs = this.time) {
    return { seq: this.seq++, hostReceivedMs, deviceMs: null };
  }
  connect(status: ConnectionEvent["status"] = "connected") {
    this.feed({ ...this.base(), type: "connection", status, info: null, reason: status === "disconnected" ? "lost" : null });
  }
  snapshot(state = this.truth, serial: number | null = this.serial) {
    this.feed({ ...this.base(), type: "facelets", facelets: toFacelets(state), source: "device", deviceSerial: serial });
  }
  /** The cube turns. Returns the event, which has not been reported yet. */
  makeMove(move: QuarterTurn): DeviceEvent {
    this.truth = applyMove(this.truth, move);
    this.serial += 1;
    return { ...this.base(), type: "move", move, hostMoveMs: this.time, deviceMs: this.time + DEVICE_AHEAD, deviceSerial: this.serial };
  }

  /** Lets time pass, calling the session exactly when it asks, or not at all if `asleep`. */
  wait(ms: number, asleep = false) {
    const end = this.time + ms;
    for (;;) {
      const call = asleep ? null : nextCallAt(this.session);
      const next = this.due.reduce((a, b) => (b.at < a.at ? b : a), { at: Infinity, run: () => {} });
      const at = Math.min(next.at, call ?? Infinity);
      if (at > end) break;
      this.time = Math.max(this.time, at);
      if (next.at === at) {
        this.due = this.due.filter((d) => d !== next);
        next.run();
      } else {
        this.input({ type: "tick", now: this.now });
      }
    }
    this.time = end;
  }
  /** Turns `gap` ms apart, the first one after `gap` too. */
  turn(moves: readonly QuarterTurn[], gap = 80) {
    for (const move of moves) {
      this.wait(gap);
      this.feed(this.makeMove(move));
    }
  }
}
