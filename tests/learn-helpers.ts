// Shared by the learn tests. Every cube, algorithm, time and fault here is made up.
import type { Hold } from "../src/algs/hold";
import { toFaceTurns } from "../src/algs/faceTurns";
import { algEffect, stickerGoesTo } from "../src/algs/effect";
import { legalPairs, type Pair } from "../src/algs/pairs";
import { sticker, stickerName } from "../src/algs/stickers";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import { FACES, OUTER_MOVES, invertMove, isQuarterTurn, type Face, type QuarterTurn } from "../src/cube/moves";
import { applyMoves, solvedState, type KPuzzle } from "../src/cube/state";
import { startTracking, track, type Tracking } from "../src/device/tracker";
import type { DeviceEvent, FaceletsEvent, MoveEvent } from "../src/device/types";
import type { Take } from "../src/learn/taking";
import {
  DEFAULT_TAKING, createTaking, nextCallAt, step, viewOf,
  type Taking, type TakingInput, type TakingSettings,
} from "../src/learn/taking";
import { random, read } from "./algs-helpers";

export const WHITE_GREEN: Hold = { top: "U", front: "F" };
export const BUFFERS = { edgeBuffer: "UF", cornerBuffer: "UFR" };
export const TURNS = OUTER_MOVES.filter(isQuarterTurn);
export const caseName = ({ buffer, first, second }: Pair) => `${buffer}>${first}>${second}`;
export const turnsOf = (alg: string, hold: Hold = WHITE_GREEN): QuarterTurn[] => toFaceTurns(read(alg), hold).moves.flat();

// ---- A cube made of stickers in space, which uses nothing from src/cube/state.ts

type Vector = [number, number, number];
const NORMALS: Record<Face, Vector> = { R: [1, 0, 0], L: [-1, 0, 0], U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1] };
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Row and column, from -1 to 1, to a place on the face, as drawn in facelets.ts. */
const PLACES: Record<Face, (row: number, column: number) => Vector> = {
  U: (r, c) => [c, 1, r], R: (r, c) => [1, -r, -c], F: (r, c) => [c, -r, 1],
  D: (r, c) => [c, -1, -r], L: (r, c) => [-1, -r, c], B: (r, c) => [-c, -r, -1],
};
const SPOTS = FACES.flatMap((face) =>
  [-1, 0, 1].flatMap((row) => [-1, 0, 1].map((column) => ({ at: PLACES[face](row, column), out: NORMALS[face] }))),
);
const spotIndex = new Map(SPOTS.map(({ at, out }, i) => [`${at.map((x) => x + 0)}/${out.map((x) => x + 0)}`, i]));

/** For each turn: where the sticker at each index goes. */
const GOES_TO = Object.fromEntries(
  TURNS.map((turn) => {
    const axis = NORMALS[turn[0] as Face];
    const direction = turn.endsWith("'") ? 1 : -1;
    const spin = (v: Vector): Vector => {
      const [side, along] = [cross(axis, v), dot(axis, v)];
      return v.map((_, i) => axis[i] * along + direction * side[i] + 0) as Vector;
    };
    return [turn, SPOTS.map(({ at, out }, i) => (dot(axis, at) === 1 ? spotIndex.get(`${spin(at)}/${spin(out)}`)! : i))];
  }),
) as Record<QuarterTurn, number[]>;

export function turnFacelets(facelets: string, turn: QuarterTurn): string {
  const after = [...facelets];
  GOES_TO[turn].forEach((to, from) => (after[to] = facelets[from]));
  return after.join("");
}

// ---- Made-up algorithms

/**
 * One algorithm for every pair of a buffer: moves that bring its three stickers to where a
 * known commutator cycles them, the commutator, and those moves undone.
 */
export function madeUpAlgs(cube: KPuzzle, buffer: "UFR" | "UF"): Map<string, { pair: Pair; alg: string }> {
  const commutator = buffer === "UFR" ? "[R U R', D]" : "[M', U2]";
  const effect = algEffect(cube, read(commutator));
  const pairs = legalPairs(buffer);
  const names = [buffer, ...new Set(pairs.map(({ first }) => first))];
  const first = names.map(sticker).find((s) => stickerName(stickerGoesTo(effect, s)) !== stickerName(s))!;
  const second = stickerGoesTo(effect, first);
  const effects = OUTER_MOVES.map((move) => algEffect(cube, read(move)));
  const setups = new Map<string, string[]>([[[first, second, stickerGoesTo(effect, second)].map(stickerName).join(">"), []]]);
  for (const [key, setup] of setups) {
    OUTER_MOVES.forEach((move, i) => {
      const next = key.split(">").map((name) => stickerName(stickerGoesTo(effects[i], sticker(name)))).join(">");
      if (!setups.has(next)) setups.set(next, [invertMove(move), ...setup]);
    });
  }
  return new Map(
    pairs.map((pair) => {
      const setup = setups.get(caseName(pair))!;
      return [caseName(pair), { pair, alg: setup.length ? `[${setup.join(" ")}: ${commutator}]` : commutator }];
    }),
  );
}

export const moveEvents = (turns: readonly QuarterTurn[], gap = 90): MoveEvent[] =>
  turns.map((move, i) => ({
    type: "move", move, seq: i, hostReceivedMs: 500 + i * gap, hostMoveMs: 500 + i * gap, deviceMs: 9000 + i * gap, deviceSerial: i & 255,
  }));

/** What `step` would give for these turns, without going through it. */
export function takeOf(cube: KPuzzle, turns: readonly QuarterTurn[], start = solvedState(cube), hold = WHITE_GREEN): Take {
  return { moves: moveEvents(turns), start, end: applyMoves(start, turns), hold };
}

// ---- A person, a cube with a connection, the real tracker, and the code under test

export interface Faults {
  /** Chances for each event or request. */
  lose: number;
  late: number;
  repeat: number;
  /** The most that a late one is late, in ms. */
  lateMs: number;
}
export const NO_FAULTS: Faults = { lose: 0, late: 0, repeat: 0, lateMs: 0 };

export class Rig {
  time = 1000;
  facelets = SOLVED_FACELETS;
  /** Every turn the cube really made. */
  readonly made: QuarterTurn[] = [];
  private readonly firstSerial: number;
  private seq = 0;
  tracking: Tracking;
  taking: Taking;
  /** How many times the cube was asked for its state by `step`. */
  asked = 0;
  answers = true;
  faults: Faults = NO_FAULTS;
  numbered = true;
  oneAtATime = false;
  private onItsWay: object | null = null;
  private wanted = false;
  readonly next: () => number;
  private due: { at: number; run: () => void }[] = [];

  constructor(cube: KPuzzle, options: { seed?: number; settings?: Partial<TakingSettings>; numbered?: boolean; oneAtATime?: boolean } = {}) {
    this.next = random(options.seed ?? 1);
    this.numbered = options.numbered ?? true;
    this.oneAtATime = options.oneAtATime ?? false;
    this.firstSerial = Math.floor(this.next() * 256);
    this.tracking = startTracking(cube);
    this.taking = createTaking({ tracking: null, settings: options.settings });
    this.connection("connected");
    this.report(this.snapshot());
  }

  get view() {
    return viewOf(this.taking);
  }
  get phase() {
    return this.taking.phase;
  }
  chance(p: number) {
    return this.next() < p;
  }
  between(low: number, high: number) {
    return low + this.next() * (high - low);
  }

  input(input: TakingInput) {
    const { taking, outputs } = step(this.taking, input);
    this.taking = taking;
    for (const _ of outputs) {
      this.asked += 1;
      this.ask();
    }
  }
  act(type: "start" | "again" | "done" | "cancel", hold = WHITE_GREEN) {
    const { time: nowMs } = this;
    this.input(type === "start" || type === "again" ? { type, nowMs, hold, discard: true, openRequests: null } : { type, nowMs });
  }
  /** Someone asks the cube, and says so. */
  sendRequest() {
    this.input({ type: "request-sent", nowMs: this.time });
    this.request();
  }
  /**
   * With `oneAtATime`, as the Lab's controller does: while a request is on its way, others
   * wait and become one. It follows the answer, or 3 seconds without one.
   */
  ask() {
    if (!this.oneAtATime) return this.sendRequest();
    if (this.onItsWay) return void (this.wanted = true);
    const mine = (this.onItsWay = {});
    this.wanted = false;
    this.later(3000, () => this.onItsWay === mine && this.isFree());
    this.sendRequest();
  }
  private isFree() {
    this.onItsWay = null;
    if (this.wanted) this.ask();
  }
  /** The page receives an event. */
  report(event: DeviceEvent) {
    const received = { ...event, seq: this.seq++, hostReceivedMs: this.time } as DeviceEvent;
    this.tracking = track(this.tracking, received);
    if (received.type === "facelets" && received.source === "device" && this.onItsWay) this.isFree();
    this.input({ type: "cube", nowMs: this.time, event: received, tracking: this.tracking });
  }
  connection(status: "connected" | "connecting" | "disconnected") {
    this.report({ type: "connection", status, info: null, reason: status === "disconnected" ? "lost" : null, seq: 0, hostReceivedMs: 0, deviceMs: null });
  }

  get serial() {
    return this.numbered ? (this.firstSerial + this.made.length) & 255 : null;
  }
  snapshot(): FaceletsEvent {
    return { type: "facelets", facelets: this.facelets, source: "device", deviceSerial: this.serial, seq: 0, hostReceivedMs: 0, deviceMs: null };
  }
  /** The cube turns. Gives the event for it, which nobody has received yet. */
  turnSilently(move: QuarterTurn): DeviceEvent {
    this.facelets = turnFacelets(this.facelets, move);
    this.made.push(move);
    return { type: "move", move, hostMoveMs: this.time, deviceMs: this.time + 70_000, deviceSerial: this.serial, seq: 0, hostReceivedMs: 0 };
  }

  later(ms: number, run: () => void) {
    this.due.push({ at: this.time + ms, run });
  }
  /** Over the air, with whatever goes wrong there. */
  private send(run: () => void) {
    const { lose, late, repeat, lateMs } = this.faults;
    const delay = () => 20 + (this.chance(late) ? this.between(0, lateMs) : 0);
    if (!this.chance(lose)) this.later(delay(), run);
    if (this.chance(repeat)) this.later(delay() + 1, run);
  }
  /** A request gets one answer, with the state when it reaches the cube. */
  request() {
    const { lose, late, lateMs } = this.faults;
    if (!this.answers || this.chance(lose)) return;
    this.later(20 + (this.chance(late) ? this.between(0, lateMs) : 0), () => {
      const event = this.snapshot();
      this.send(() => this.report(event));
    });
  }
  turn(move: QuarterTurn) {
    const event = this.turnSilently(move);
    this.send(() => this.report(event));
  }
  turnAll(moves: readonly QuarterTurn[], gap = 80) {
    for (const move of moves) {
      this.turn(move);
      this.wait(gap);
    }
  }

  /** Lets time pass, with ticks exactly when they are asked for. Stops early at `until`. */
  wait(ms: number, until: () => boolean = () => false) {
    const end = this.time + ms;
    while (!until()) {
      const call = nextCallAt(this.taking) ?? Infinity;
      const next = this.due.reduce((a, b) => (b.at < a.at ? b : a), { at: Infinity, run: () => {} });
      const at = Math.min(next.at, call);
      if (at > end) {
        this.time = end;
        return;
      }
      this.time = Math.max(this.time, at);
      if (next.at === at) {
        this.due = this.due.filter((d) => d !== next);
        next.run();
      } else {
        this.input({ type: "tick", nowMs: this.time });
      }
    }
  }
  /** Presses start, and waits for the word to go. */
  start(hold = WHITE_GREEN) {
    this.act("start", hold);
    this.wait(200);
  }
  /** Presses done, and waits for the answer. */
  done() {
    this.act("done");
    this.wait(200);
  }
}

// ---- One random attempt

export interface Attempt {
  /** "going on" if done was pressed before any turn arrived. */
  phase: "taken" | "failed" | "going on" | "stuck";
  failure: string | null;
  /** He did exactly the algorithm, waited to be told, and pressed done after it. */
  clean: boolean;
  /** Null unless "taken". The wrong ones say how. */
  wrong: string | null;
  take: Take | null;
  /** The turns made from pressing start to pressing done. */
  truth: QuarterTurn[];
}

/** Just over the longest that any wait may take. */
const PATIENCE_MS = DEFAULT_TAKING.waitMs + 1;

/** Several attempts in a row on one cube, so that the end of one can disturb the next. */
export function* attempts(cube: KPuzzle, algs: readonly (readonly QuarterTurn[])[], seed: number, faults: Faults, careless: number, oneAtATime = false): Generator<Attempt> {
  const rig = new Rig(cube, { seed, oneAtATime });
  rig.faults = faults;
  const any = <T>(list: readonly T[]): T => list[Math.floor(rig.next() * list.length)];
  const settled = () => rig.phase === "taken" || rig.phase === "failed";
  for (let round = 0; round < 4; round++) {
    let clean = true;
    const slip = () => {
      const did = rig.chance(careless);
      if (did) clean = false;
      return did;
    };
    // Turns from before, and requests by the rest of the page.
    for (let i = Math.floor(rig.between(0, 4)); i > 0; i--) rig.turnAll([any(TURNS)], rig.between(20, 150));
    if (!slip()) rig.wait(rig.between(150, 1500));
    if (rig.chance(0.2)) {
      rig.ask();
    }
    // The page asks for as long as the state is not known, but he need not wait for that.
    for (let i = 0; i < 10 && rig.tracking.status !== "synced" && !rig.chance(careless); i++) {
      rig.ask();
      rig.wait(500);
    }

    const from = rig.made.length;
    rig.act(rig.phase === "off" ? "start" : "again");
    if (slip()) rig.turnAll([any(TURNS)], rig.between(0, 60));
    rig.wait(PATIENCE_MS, () => rig.phase !== "starting");
    if (rig.phase === "doing") {
      rig.wait(rig.between(0, 300));
      const moves = [...any(algs)];
      const at = Math.floor(rig.next() * moves.length);
      if (slip()) moves.splice(at, 1);
      if (slip()) moves.splice(at, 0, any(TURNS));
      if (slip()) moves[at % moves.length] = any(TURNS);
      if (slip()) {
        const extra = any(TURNS);
        moves.splice(at, 0, extra, invertMove(extra) as QuarterTurn);
      }
      for (const move of moves) rig.turnAll([move], rig.between(5, 180));
      if (rig.chance(0.1)) {
        rig.ask();
      }
      rig.wait(rig.between(0, 400));
    }
    const until = rig.made.length;
    if (rig.phase === "doing") {
      rig.act("done");
      while (slip()) rig.turnAll([any(TURNS)], rig.between(0, 200));
      rig.wait(PATIENCE_MS, () => rig.phase !== "finishing");
    }
    const take = rig.view.take;
    const phase = settled() ? (rig.phase as "taken" | "failed") : rig.phase === "doing" ? "going on" : "stuck";
    let wrong: string | null = null;
    if (take) {
      const turns = take.moves.map(({ move }) => move);
      const really = rig.made.slice(from, from + turns.length);
      if (turns.join() !== really.join()) wrong = `took ${turns.join(" ")} but it was ${really.join(" ")}`;
      else if (turns.length < until - from) wrong = `left out the last ${until - from - turns.length} turns`;
    }
    if (phase === "going on") rig.act("cancel");
    yield { phase, failure: rig.taking.failure, clean, wrong, take, truth: rig.made.slice(from, until) };
  }
}
