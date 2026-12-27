// Long simulated sessions, and sessions with faults compared with the true cube.
import { describe, expect, test } from "vitest";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMoves, loadCube, toFacelets, type CubeState } from "../src/cube/state";
import type { DeviceEvent } from "../src/device/types";
import { checkAttempt } from "../src/storage/check";
import { inverseCase, pairOfCase } from "../src/training/cases";
import type { AttemptRecord } from "../src/training/session";
import { fromFacelets, random, scramble } from "./algs-helpers";
import { afterPair, madeUpAlgs, Rig, turnsOf, undo, WHITE_GREEN, type RigOptions } from "./training-helpers";

const cube = await loadCube();
const algs = new Map([...madeUpAlgs(cube, "UFR"), ...madeUpAlgs(cube, "UF")].map(([name, text]) => [name, turnsOf(text)]));
const names = [...algs.keys()];
const FACE_TURNS: QuarterTurn[] = ["U", "R", "F", "D", "L", "B", "U'", "R'", "F'", "D'", "L'", "B'"];

/** Run with VITE_SHOW_COUNTS=1 and --disable-console-intercept to see the counts. */
const SHOW = import.meta.env.VITE_SHOW_COUNTS;
const ATTEMPTS = 2000;

describe(`sessions of ${ATTEMPTS} attempts`, () => {
  type Situation = (rig: Rig, moves: QuarterTurn[], next: () => number) => void;
  const falseStart = (moves: QuarterTurn[]) => moves.slice(0, 3);
  const situations: Record<string, { play: Situation; recovered: number }> = {
    clean: { recovered: 0, play: (rig, moves) => rig.turn(moves) },
    "wrong turn, undone at once": {
      recovered: 0,
      play: (rig, moves, next) => {
        const at = Math.floor(next() * moves.length);
        const wrong = FACE_TURNS[Math.floor(next() * 12)];
        rig.turn([...moves.slice(0, at), wrong, ...undo([wrong]), ...moves.slice(at)]);
      },
    },
    "false start, undone": {
      recovered: 0,
      play: (rig, moves) => {
        rig.turn([...falseStart(moves), ...undo(falseStart(moves))]);
        rig.wait(300);
        rig.turn(moves);
      },
    },
    "false start, not undone": {
      recovered: ATTEMPTS,
      play: (rig, moves) => {
        rig.turn(falseStart(moves));
        rig.wait(300);
        rig.turn(moves);
      },
    },
    "stray turn after the end, not undone": {
      recovered: ATTEMPTS - 1,
      play: (rig, moves, next) => {
        const { number } = rig.view.prompt!;
        rig.turn(moves);
        // Only the first is accepted at once: the others wait for the pause.
        if (rig.view.prompt!.number === number) rig.wait(500);
        rig.turn([FACE_TURNS[Math.floor(next() * 12)]]);
      },
    },
  };

  test.each(Object.entries(situations))("%s", (what, { play, recovered }) => {
    const next = random(41);
    const rig = Rig.started(cube, { cases: names, start: scramble(cube, next), seed: 41 });
    for (let i = 0; i < ATTEMPTS; i++) {
      const { name, number } = rig.view.prompt!;
      expect(number).toBe(i + 1);
      rig.wait(700 + next() * 800);
      play(rig, algs.get(name)!, next);
      rig.wait(500);
      expect(rig.ended).toHaveLength(i + 1);
      rig.inputs.length = 0;
    }
    rig.act("stop");
    rig.wait(100);
    const settled = rig.settled.map(({ record }) => record);
    if (SHOW) {
      const [right, late] = [settled.filter(({ outcome }) => outcome === "correct").length, settled.filter((r) => r.recovered).length];
      console.log(`${what}: ${right} of ${ATTEMPTS} correct, ${late} of them recovered`);
    }
    expect(settled.filter(({ outcome }) => outcome === "correct")).toHaveLength(ATTEMPTS);
    expect(settled.filter((record) => record.recovered)).toHaveLength(recovered);
  }, 120_000);
});

test("in long random sessions, the saved turns lead from each attempt to the next", () => {
  let [forgiven, dropped, whilePaused] = [0, 0, 0];
  for (let seed = 1; seed <= 20; seed++) {
    const next = random(seed);
    const list = seed % 3 === 0 ? names.slice(seed, seed + 1) : seed % 3 === 1 ? [names[seed], inverseCase(names[seed])] : names;
    const rig = Rig.started(cube, { cases: list, start: scramble(cube, next), seed, settings: { timeLimitMs: seed % 4 ? null : 8000, besideInverse: seed % 2 === 0 } });
    let made: QuarterTurn[] = [];
    for (let i = 0; i < 100; i++) {
      const { prompt } = rig.view;
      const moves = algs.get(prompt?.name ?? names[0])!;
      const anyTurns = Array.from({ length: 1 + Math.floor(next() * 3) }, () => FACE_TURNS[Math.floor(next() * 12)]);
      const kind = next();
      if (kind < 0.3) made = moves;
      else if (kind < 0.55) made = undo(moves);
      else if (kind < 0.75) made = undo(made);
      else made = anyTurns;
      rig.turn(made);
      if (next() < 0.7) rig.wait(next() * 2000);
      if (next() < 0.3) rig.act((["skip", "retry", "retry-last", "pause", "resume"] as const)[Math.floor(next() * 5)]);
      if (rig.view.phase === "paused" && next() < 0.6) {
        rig.turn(anyTurns);
        whilePaused++;
        rig.act("resume");
      }
      if (rig.view.undone) forgiven++;
    }
    rig.act("stop");
    rig.wait(3000);
    const records = rig.settled.map(({ record }) => record);
    records.slice(1).forEach((record, i) => {
      const before = records[i];
      if (record.number > before.number + 1) dropped++;
      const end = applyMoves(fromFacelets(cube, before.startFacelets), [...before.moves, ...record.leadIn]);
      expect(record.startFacelets, `seed ${seed}, attempt ${record.number}`).toBe(toFacelets(end));
    });
  }
  expect(Math.min(forgiven, dropped, whilePaused)).toBeGreaterThan(20);
}, 60_000);

/** What really happened, with some of it lost, late, repeated, out of order or reported wrongly. */
class FaultyRig extends Rig {
  readonly moves: QuarterTurn[] = [];
  readonly states: string[];
  connected = true;
  faults = 0;
  constructor(readonly next: () => number, readonly rate: number, readonly misreport: boolean, options: RigOptions) {
    super(cube, options);
    this.states = [toFacelets(this.truth)];
    this.connect();
    this.snapshot();
    this.act("start");
  }
  override makeMove(move: QuarterTurn): DeviceEvent {
    const event = super.makeMove(move);
    this.moves.push(move);
    this.states.push(toFacelets(this.truth));
    return event;
  }
  private deliver(event: DeviceEvent, delay: number) {
    this.later(delay, () => {
      const times = { seq: this.seq++, hostReceivedMs: this.time };
      if (this.connected) this.feed(event.type === "move" ? { ...event, ...times, hostMoveMs: this.time } : { ...event, ...times });
    });
  }
  private delay() {
    return this.chance() ? this.next() * 900 : 15;
  }
  private chance() {
    const hit = this.next() < this.rate;
    if (hit) this.faults++;
    return hit;
  }
  /** The state now, delivered later. Sometimes never, or twice. */
  override answer() {
    if (this.chance()) return;
    const event: DeviceEvent = { ...this.base(), type: "facelets", facelets: toFacelets(this.truth), source: "device", deviceSerial: this.serial };
    this.deliver(event, 25 + this.delay());
    if (this.chance()) this.deliver(event, this.delay());
  }
  perform(moves: readonly QuarterTurn[]) {
    for (const move of moves) {
      this.wait(30 + this.next() * 100);
      const event = this.makeMove(move);
      if (this.chance()) {
        // Now and then many in a row, though never as many as the serials cannot show.
        for (let more = this.next() < 0.2 ? Math.floor(this.next() * 150) : 0; more > 0; more--) this.makeMove(this.anyTurn());
        continue;
      }
      const wrongly = this.misreport && event.type === "move" && this.chance();
      this.deliver(wrongly ? { ...event, move: this.anyTurn() } : event, this.delay());
      if (this.chance()) this.deliver(event, this.delay());
      if (this.chance()) this.answer();
      if (this.chance() && this.next() < 0.2) this.reconnect();
    }
  }
  anyTurn() {
    return FACE_TURNS[Math.floor(this.next() * 12)];
  }
  private reconnect() {
    this.connect("disconnected");
    this.connected = false;
    this.wait(this.next() * 1000);
    this.connected = true;
    this.connect();
    this.answer();
  }

  /** Whether these turns were really made in a row from that state, and really did what the record says. */
  isTrue({ startFacelets, moves, done, recoveredFrom }: AttemptRecord): boolean {
    for (let at = this.moves.length - moves.length; at >= 0; at--) {
      if (this.states[at] !== startFacelets || moves.some((move, i) => this.moves[at + i] !== move)) continue;
      if (done === null || done === "other") return true;
      const start: CubeState = fromFacelets(cube, this.states[at + (recoveredFrom ?? 0)]);
      if (toFacelets(afterPair(cube, start, pairOfCase(done), WHITE_GREEN)) === this.states[at + moves.length]) return true;
    }
    return false;
  }
}

/** One made-up person, one session. */
function practise(seed: number, misreport: boolean) {
  const next = random(seed);
  const rate = [0.001, 0.003, 0.01, 0.03][seed % 4];
  const list = seed % 3 === 0 ? names.filter((_, i) => i % 97 === seed % 97) : names;
  const rig = new FaultyRig(next, rate, misreport, {
    cases: list, start: scramble(cube, next), seed, answerMs: 0, settings: { timeLimitMs: seed % 5 === 0 ? 6000 : null, besideInverse: seed % 7 === 0 },
  });
  for (let i = 0; i < 40; i++) {
    // As the app does: keep asking while not in sync.
    for (let tries = 0; !rig.view.prompt && tries < 50; tries++) {
      if (rig.tracking.status !== "synced") rig.answer();
      rig.wait(200);
    }
    const name = rig.view.prompt?.name ?? names[0];
    const moves = algs.get(name)!;
    rig.wait(next() * 1500);
    const kind = next();
    if (kind < 0.55) rig.perform(moves);
    else if (kind < 0.65) rig.perform(undo(moves));
    else if (kind < 0.7) rig.perform(algs.get(names[Math.floor(next() * names.length)])!);
    else if (kind < 0.8) {
      rig.perform(Array.from({ length: 1 + Math.floor(next() * 3) }, () => rig.anyTurn()));
      rig.wait(next() * 400);
      rig.perform(moves);
    } else if (kind < 0.85) rig.perform([...moves, rig.anyTurn()]);
    else if (kind < 0.9) rig.perform([...moves.slice(0, 4), rig.anyTurn(), ...moves.slice(4)]);
    else if (kind < 0.95) rig.act((["skip", "retry", "show-algorithm"] as const)[Math.floor(next() * 3)]);
    else {
      rig.act("pause");
      rig.perform([rig.anyTurn()]);
      rig.act("resume");
    }
    if (next() < 0.8) rig.wait(next() * 1200);
  }
  rig.act("stop");
  rig.wait(3000);
  return rig;
}

const ID = "11111111-1111-4111-8111-111111111111";
const SEEDS = 400;
test.each([["lost, late, repeated and reordered events", false], ["and turns reported wrongly", true]] as const)(
  `with %s, no settled answer is wrong (seeds 1 to ${SEEDS})`,
  (what, misreport) => {
    const counts = { faults: 0, attempts: 0, correct: 0, recovered: 0, incorrect: 0, invalid: 0, takenBack: 0, wrongAtFirst: 0 };
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rig = practise(seed, misreport);
      const { ended, settled } = rig;
      expect(settled.map(({ number }) => number), `seed ${seed}`).toEqual(ended.map(({ number }) => number));
      settled.forEach(({ record, number }, i) => {
        // Throws if storage would refuse it.
        checkAttempt({ ...record, id: ID, sessionId: ID }, "It");
        const judged = record.outcome === "correct" || record.outcome === "incorrect";
        if (judged) expect(rig.isTrue(record), `seed ${seed}, attempt ${number}`).toBe(true);
        if (record.outcome === "correct") expect(record.done).toBe(record.case);
        expect(record.invalidReason !== null).toBe(record.outcome === "invalid");
        if (record.outcome === "correct") counts.correct++;
        if (record.recovered) counts.recovered++;
        if (record.outcome === "incorrect") counts.incorrect++;
        if (record.outcome === "invalid") counts.invalid++;
        const first = ended[i].record;
        if (first.outcome === "correct" && !judged) counts.takenBack++;
        if (first.outcome === "correct" && !rig.isTrue(first)) counts.wrongAtFirst++;
      });
      counts.faults += rig.faults;
      counts.attempts += settled.length;
    }
    if (SHOW) console.log(what, JSON.stringify(counts));
    // The test is only worth something if plenty was judged and plenty went wrong.
    expect(counts.correct).toBeGreaterThan(3000);
    expect(counts.recovered).toBeGreaterThan(200);
    expect(counts.incorrect).toBeGreaterThan(500);
    expect(counts.invalid).toBeGreaterThan(500);
    // Numbered turns are right even before the cube confirms them. Misreported ones are not.
    if (misreport) expect(counts.wrongAtFirst).toBeGreaterThan(0);
    else expect(counts.wrongAtFirst).toBe(0);
  },
  180_000,
);

test("a session of 5,000 attempts keeps no more than a short one", () => {
  const next = random(5);
  const rig = Rig.started(cube, { cases: names, start: scramble(cube, next), seed: 5 });
  const size = () => {
    const { cube: _, tracking: _t, chain: _c, algorithmIds: _a, ...rest } = rig.session;
    return JSON.stringify(rest).length;
  };
  const sizes: number[] = [];
  const times: number[] = [];
  let began = performance.now();
  for (let i = 1; i <= 5000; i++) {
    const { name } = rig.view.prompt!;
    // One in ten is wrong, so that missed cases keep coming.
    rig.turn(i % 10 === 0 ? undo(algs.get(name)!) : algs.get(name)!);
    rig.wait(600);
    rig.inputs.length = 0;
    rig.outputs.length = 0;
    if (i % 1000 === 0) {
      sizes.push(size());
      times.push(Math.round(performance.now() - began));
      began = performance.now();
    }
  }
  if (SHOW) console.log("ms per 1,000 attempts", times, "sizes", sizes);
  expect(rig.view.prompt!.number).toBe(5001);
  expect(Math.max(...sizes)).toBeLessThan(sizes[0] * 1.2);
}, 120_000);
