import { describe, expect, test } from "vitest";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMove, applyMoves, loadCube, toFacelets } from "../src/cube/state";
import { inverseCase, pairOfCase } from "../src/training/cases";
import { seededRandom } from "../src/training/choose";
import { MAX_TURNS, createSession, nextCallAt, step, type SessionAction } from "../src/training/session";
import { DEFAULT_SETTINGS } from "../src/training/settings";
import { random, scramble } from "./algs-helpers";
import { afterPair, madeUpAlgs, Rig, turnsOf, undo, WALL, WHITE_GREEN, type RigOptions } from "./training-helpers";

const cube = await loadCube();
const corners = madeUpAlgs(cube, "UFR");
const names = [...corners.keys()];
const turns = (name: string) => turnsOf(corners.get(name)!);
const [A, B] = ["UFR>UBL>FDR", "UFR>LUB>DBR"];
const alg = turns(A);
/** Three turns that no algorithm here starts with. */
const FALSE_START: QuarterTurn[] = ["F", "L", "B"];

/** Always prompts A. */
const only = (options: Partial<RigOptions> = {}) =>
  Rig.started(cube, { cases: [A], start: scramble(cube, random(1)), ...options });
const outcomes = (rig: Rig) => rig.ended.map(({ record }) => record.outcome);

describe("starting", () => {
  test("nothing is prompted until started and in sync", () => {
    const rig = new Rig(cube, { cases: [A] });
    expect(rig.view).toMatchObject({ phase: "idle", prompt: null });
    rig.act("start");
    expect(rig.view).toMatchObject({ phase: "waiting", waitingFor: "sync", prompt: null });
    rig.connect();
    expect(rig.view.phase).toBe("waiting");
    rig.snapshot();
    expect(rig.view).toMatchObject({ phase: "recall", waitingFor: null, prompt: { name: A, number: 1, hinted: false } });
  });

  test("a cube that does not number its turns cannot be judged, so nothing is prompted", () => {
    const rig = new Rig(cube, { cases: [A] });
    rig.connect();
    rig.snapshot(rig.truth, null);
    rig.act("start");
    expect(rig.view).toMatchObject({ phase: "waiting", waitingFor: "serials", prompt: null });
  });

  test("impossible options are refused", () => {
    const pair = pairOfCase(A);
    const good = { cube, cases: [{ pair, algorithmId: null }], settings: DEFAULT_SETTINGS, random: seededRandom(1), tracking: null };
    expect(() => createSession(good)).not.toThrow();
    expect(() => createSession({ ...good, cases: [] })).toThrow("case");
    expect(() => createSession({ ...good, cases: [{ pair: { ...pair, second: "UBL" }, algorithmId: null }] })).toThrow("three different pieces");
    const lyingDown = { ...DEFAULT_SETTINGS, hold: { top: "U", front: "D" } } as const;
    expect(() => createSession({ ...good, settings: lyingDown })).toThrow("top and front colours");
    for (const wrong of [{ restMs: 0 }, { judgeMs: 149 }, { timeLimitMs: 0 }, { avoidRecent: -1 }, { missedAfter: 1.5 }, { lateMovesMs: NaN }]) {
      expect(() => createSession({ ...good, settings: { ...DEFAULT_SETTINGS, ...wrong } as typeof DEFAULT_SETTINGS })).toThrow();
    }
  });
});

describe("a clean attempt", () => {
  test("is accepted at the turn that finishes it, with the next prompt at once", () => {
    const rig = only({ algorithmId: "an id" });
    const start = rig.truth;
    rig.wait(2000);
    rig.turn(alg.slice(0, -1));
    expect(rig.ended).toEqual([]);
    expect(rig.view.phase).toBe("execution");
    rig.turn(alg.slice(-1));
    const executionMs = (alg.length - 1) * 80;
    expect(rig.ended).toEqual([
      {
        number: 1,
        invalidReason: null,
        leadIn: [],
        record: {
          case: A,
          algorithmId: "an id",
          promptedAt: new Date(WALL + 1000).toISOString(),
          endedAt: new Date(WALL + rig.time).toISOString(),
          outcome: "correct",
          recovered: false,
          recoveredFrom: null,
          hinted: false,
          recallMs: 2080,
          recallTiming: "host",
          executionMs,
          done: A,
          moves: alg,
          moveMs: alg.map((_, i) => i * 80),
          moveTiming: "device",
          startFacelets: toFacelets(start),
        },
      },
    ]);
    expect(rig.view).toMatchObject({ phase: "recall", prompt: { number: 2, name: A, shownAtMs: rig.time }, unconfirmed: 1 });
  });

  test("is settled only once the cube's own state agrees", () => {
    const rig = only();
    rig.turn(alg);
    expect(rig.settled).toEqual([]);
    expect(rig.outputs.at(-1)).toEqual({ type: "request-facelets" });
    rig.wait(40);
    expect(rig.settled).toEqual(rig.ended);
    expect(rig.view.unconfirmed).toBe(0);
  });

  test("starts the next one from the matched state", () => {
    const rig = Rig.started(cube, { cases: names, start: scramble(cube, random(2)) });
    for (let i = 0; i < 30; i++) {
      const before = rig.truth;
      const { name } = rig.view.prompt!;
      rig.turn(turns(name));
      rig.wait(300);
      const last = rig.ended.at(-1)!;
      expect(last.record).toMatchObject({ outcome: "correct", case: name, startFacelets: toFacelets(before) });
      expect(toFacelets(rig.truth)).toBe(toFacelets(afterPair(cube, before, pairOfCase(name), WHITE_GREEN)));
    }
    expect(rig.settled).toHaveLength(30);
  });

  test("asks again after a pause if the first answer came too late to use", () => {
    const rig = only({ answerMs: null });
    rig.turn(alg);
    rig.turn(["U"], 20);
    const asked = () => rig.outputs.filter(({ type }) => type === "request-facelets").length;
    expect(asked()).toBe(1);
    rig.wait(150);
    expect(asked()).toBe(2);
    rig.snapshot();
    expect(rig.settled).toHaveLength(1);
  });
});

describe("a wrong attempt", () => {
  test("the inverse is named, but only after a pause", () => {
    const rig = Rig.started(cube, { cases: [A, B], seed: 3 });
    const { name } = rig.view.prompt!;
    rig.turn(undo(turns(name)));
    rig.wait(499);
    expect(rig.ended).toEqual([]);
    expect(rig.view.did).toBeNull();
    rig.wait(1);
    expect(rig.ended[0].record).toMatchObject({ outcome: "incorrect", done: inverseCase(name), recovered: false });
    expect(rig.ended[0].record.executionMs).toBe((turns(name).length - 1) * 80);
    // It finished at its last turn, not when the pause ended.
    expect(rig.ended[0].record.endedAt).toBe(new Date(WALL + rig.time - 500).toISOString());
    expect(rig.view.prompt).toMatchObject({ number: 2 });
    rig.turn(turns(rig.view.prompt!.name));
    expect(outcomes(rig)).toEqual(["incorrect", "correct"]);
  });

  test("another pair is named", () => {
    const rig = only();
    rig.turn(turns(B));
    rig.wait(500);
    expect(rig.ended[0].record).toMatchObject({ outcome: "incorrect", case: A, done: B });
  });

  test("anything else is said to be neither, and the attempt stays open", () => {
    const rig = only();
    rig.turn(["R", "U"]);
    rig.wait(499);
    expect(rig.view.did).toBeNull();
    rig.wait(1);
    expect(rig.view).toMatchObject({ phase: "execution", did: "other", prompt: { number: 1 } });
    rig.turn(["U'"]);
    expect(rig.view.did).toBeNull();
    rig.turn(["R'"]);
    rig.wait(500);
    expect(rig.view.did).toBeNull();
    rig.turn(alg);
    expect(rig.ended[0].record).toMatchObject({ outcome: "correct", recovered: false });
    expect(rig.ended[0].record.moves).toHaveLength(alg.length + 4);
  });

  test("a pause part-way changes nothing", () => {
    const rig = only();
    rig.turn(alg.slice(0, 4));
    rig.wait(3000);
    rig.turn(alg.slice(4));
    expect(rig.ended[0].record).toMatchObject({ outcome: "correct", recovered: false, recoveredFrom: null });
  });
});

describe("the rest rule", () => {
  test("accepts from a paused state, only after another pause", () => {
    const rig = only();
    rig.turn(FALSE_START);
    rig.wait(400);
    rig.turn(alg);
    rig.wait(499);
    expect(rig.ended).toEqual([]);
    rig.wait(1);
    const { record } = rig.ended[0];
    expect(record).toMatchObject({ outcome: "correct", done: A, recovered: true, recoveredFrom: 3 });
    expect(record.moves).toEqual([...FALSE_START, ...alg]);
    // From the first turn, with the false start.
    expect(record.executionMs).toBe(2 * 80 + 400 + alg.length * 80);
    expect(record.endedAt).toBe(new Date(WALL + rig.time - 500).toISOString());
    rig.turn(alg);
    expect(rig.ended[1].record).toMatchObject({ outcome: "correct", recovered: false });
  });

  test("a rest is a pause of the set length", () => {
    for (const [gap, count] of [[149, 0], [150, 1]]) {
      const rig = only();
      rig.turn(FALSE_START);
      rig.turn(alg.slice(0, 1), gap);
      rig.turn(alg.slice(1));
      rig.wait(500);
      expect(rig.ended).toHaveLength(count);
      if (!count) expect(rig.view.did).toBe("other");
    }
  });

  test("turning on before the second pause ends the match", () => {
    const rig = only();
    rig.turn(FALSE_START);
    rig.wait(400);
    rig.turn(alg);
    rig.wait(300);
    rig.turn(["U"]);
    rig.wait(5000);
    expect(rig.ended).toEqual([]);
    expect(rig.view.did).toBe("other");
  });

  test("turns after the match that cancel out belong to neither attempt", () => {
    const rig = only();
    rig.turn(FALSE_START);
    rig.wait(400);
    rig.turn([...alg, "U", "U'"]);
    const finished = rig.time - 160;
    rig.wait(500);
    expect(rig.ended[0].record).toMatchObject({ recovered: true, endedAt: new Date(WALL + finished).toISOString() });
    expect(rig.ended[0].record.moves).toEqual([...FALSE_START, ...alg]);
    rig.turn(alg);
    expect(rig.ended[1]).toMatchObject({ leadIn: ["U", "U'"], record: { moves: alg } });
  });

  test("undoing the inverse is not doing the pair", () => {
    const rig = only();
    rig.turn(undo(alg));
    rig.wait(300);
    rig.turn(alg);
    rig.wait(2000);
    expect(rig.ended).toEqual([]);
    expect(rig.view.did).toBeNull();
    rig.turn(alg);
    expect(rig.ended[0].record).toMatchObject({ outcome: "correct", recovered: false });
  });

  test("nor is undoing the inverse after a false start", () => {
    const rig = only();
    rig.turn(FALSE_START);
    rig.wait(300);
    rig.turn(undo(alg));
    rig.wait(300);
    rig.turn(alg);
    rig.wait(2000);
    expect(rig.ended).toEqual([]);
    rig.turn(alg);
    rig.wait(500);
    expect(rig.ended[0].record).toMatchObject({ recovered: true, recoveredFrom: 3 + 2 * alg.length });
  });

  test("if everything together is another pair, that is what was done", () => {
    // A's inverse, a short pause, then B's algorithm after A twice: in all, B.
    const rig = only();
    rig.turn([...undo(alg), ...undo(alg)]);
    rig.wait(300);
    // A three times is nothing, so this is A from the pause, and A's inverse in all.
    rig.turn(alg);
    rig.wait(500);
    expect(rig.ended[0].record).toMatchObject({ outcome: "correct", recovered: false });
    const other = only();
    other.turn([...turns(B), ...undo(alg)]);
    other.wait(300);
    other.turn(alg);
    other.wait(500);
    expect(other.ended[0].record).toMatchObject({ outcome: "incorrect", done: B, recovered: false });
  });
});

describe("turns just after a match", () => {
  test("do not count towards recall if they cancel out", () => {
    const rig = only();
    rig.turn(alg);
    const shown = rig.time;
    rig.turn(["R", "L", "L'", "R'"], 30);
    rig.wait(1000);
    expect(rig.view.phase).toBe("recall");
    rig.turn(alg);
    expect(rig.ended[1]).toMatchObject({ leadIn: ["R", "L", "L'", "R'"], record: { moves: alg, recoveredFrom: null } });
    expect(rig.ended[1].record.recallMs).toBe(rig.time - shown - (alg.length - 1) * 80);
  });

  test("count if they came after a pause, or there was a pause among them", () => {
    for (const [before, between] of [[150, 30], [30, 150]]) {
      const rig = only();
      rig.turn(alg);
      rig.turn(["R"], before);
      rig.turn(["R'"], between);
      rig.turn(alg);
      expect(rig.ended[1]).toMatchObject({ leadIn: [], record: { recallMs: before } });
      expect(rig.ended[1].record.moves).toEqual(["R", "R'", ...alg]);
    }
  });

  test("count at the start of a session, where there was no match", () => {
    const rig = only();
    rig.turn(["R", "R'", ...alg], 30);
    expect(rig.ended[0]).toMatchObject({ leadIn: [], record: { recallMs: 30 } });
  });

  test("a stray turn that is not undone needs the rest rule", () => {
    const rig = only();
    rig.turn([...alg, "U"]);
    rig.wait(1000);
    rig.turn(alg);
    rig.wait(500);
    expect(rig.ended[1].record).toMatchObject({ outcome: "correct", recovered: true, recoveredFrom: 1 });
  });
});

describe("events that are lost, late or corrected", () => {
  test("a lost turn makes the attempt invalid, and the next starts from the cube's own state", () => {
    const rig = only();
    rig.turn(alg.slice(0, 3));
    rig.makeMove(alg[3]);
    rig.turn(alg.slice(4));
    expect(rig.ended).toHaveLength(1);
    expect(rig.ended[0]).toMatchObject({ invalidReason: "moves-missing", record: { outcome: "invalid", done: null, executionMs: null } });
    expect(rig.view).toMatchObject({ phase: "waiting", waitingFor: "sync", prompt: null });
    rig.wait(1000);
    rig.snapshot();
    expect(rig.view).toMatchObject({ phase: "recall", prompt: { number: 2 } });
    rig.turn(alg);
    expect(rig.ended[1].record).toMatchObject({ outcome: "correct" });
  });

  test("a lost connection makes it invalid", () => {
    const rig = only();
    rig.turn(alg.slice(0, 3));
    rig.connect("disconnected");
    expect(rig.ended[0]).toMatchObject({ invalidReason: "disconnected", record: { outcome: "invalid" } });
    rig.connect();
    rig.snapshot();
    expect(rig.view.prompt).toMatchObject({ number: 2 });
  });

  test("a snapshot that overtakes turns is not judged until they arrive", () => {
    const rig = only({ answerMs: null });
    rig.turn(alg.slice(0, -2));
    rig.wait(80);
    const late = [rig.makeMove(alg.at(-2)!), rig.makeMove(alg.at(-1)!)];
    rig.snapshot();
    expect(rig.view.waitingFor).toBe("late-moves");
    rig.wait(700);
    expect(rig.ended).toEqual([]);
    rig.feed(late[0]);
    expect(rig.ended).toEqual([]);
    rig.feed(late[1]);
    expect(rig.ended[0].record).toMatchObject({ outcome: "correct", moves: alg });
    // That snapshot is also the proof.
    expect(rig.settled).toEqual(rig.ended);
  });

  test("a match among late turns is found, and the turns after it belong to the next attempt", () => {
    const rig = only({ answerMs: null });
    const late = [...alg, "U" as const].map((move) => rig.makeMove(move));
    rig.snapshot();
    rig.wait(100);
    late.forEach((event) => rig.feed(event));
    expect(rig.ended).toHaveLength(1);
    expect(rig.ended[0].record).toMatchObject({ outcome: "correct", moves: alg });
    rig.wait(500);
    rig.turn(alg);
    rig.wait(500);
    expect(rig.ended[1].record).toMatchObject({ recovered: true, recoveredFrom: 1 });
  });

  test("turns that never arrive make it invalid after a while, and the next can start", () => {
    const rig = only({ answerMs: null });
    alg.forEach((move) => rig.makeMove(move));
    rig.snapshot();
    rig.wait(999);
    expect(rig.ended).toEqual([]);
    rig.wait(1);
    expect(rig.ended[0]).toMatchObject({ invalidReason: "moves-missing", record: { outcome: "invalid", moves: [] } });
    expect(rig.view.prompt).toMatchObject({ number: 2 });
    rig.turn(alg);
    expect(rig.ended[1].record).toMatchObject({ outcome: "correct", moves: alg });
  });

  test("a correct is taken back if the cube's state then disagrees", () => {
    const rig = only({ answerMs: null });
    rig.turn(alg);
    expect(rig.ended[0].record.outcome).toBe("correct");
    const other = applyMove(rig.truth, "R");
    rig.snapshot(other);
    expect(rig.settled).toHaveLength(2);
    expect(rig.settled[0]).toMatchObject({
      number: 1, invalidReason: "state-corrected", record: { outcome: "invalid", done: null, executionMs: null, moves: alg },
    });
    expect(rig.view.last).toEqual(rig.settled[1]);
    // The next one was prompted from a wrong state, so it goes too.
    expect(rig.settled[1]).toMatchObject({ number: 2, invalidReason: "state-corrected" });
    rig.truth = other;
    rig.turn(alg);
    expect(rig.ended.at(-1)!.record).toMatchObject({ outcome: "correct", startFacelets: toFacelets(other) });
  });

  test("the screen's last attempt changes when it is taken back", () => {
    const rig = only({ answerMs: null });
    rig.turn(alg);
    rig.act("pause");
    expect(rig.view.last!.record.outcome).toBe("correct");
    rig.snapshot(applyMove(rig.truth, "R"));
    expect(rig.view.last).toMatchObject({ number: 1, invalidReason: "state-corrected", record: { outcome: "invalid" } });
  });

  test("waiting for late turns is not a pause", () => {
    const rig = only({ answerMs: null });
    rig.turn(["U"]);
    const late = alg.map((move) => rig.makeMove(move));
    rig.snapshot();
    rig.wait(700);
    late.forEach((event) => rig.feed({ ...event, hostReceivedMs: rig.time }));
    rig.wait(500);
    expect(rig.ended).toEqual([]);
    expect(rig.view.did).toBe("other");
  });

  test("a correct or recovered answer that was never confirmed does not stand", () => {
    const rig = only({ answerMs: null });
    rig.turn(FALSE_START);
    rig.wait(300);
    rig.turn(alg);
    rig.wait(500);
    rig.act("skip");
    rig.turn(["U"]);
    rig.act("skip");
    rig.connect("disconnected");
    expect(rig.settled.map(({ invalidReason }) => invalidReason)).toEqual(["unconfirmed", null, null, "disconnected"]);
    expect(rig.settled[0].record).toMatchObject({ outcome: "invalid", recovered: false, recoveredFrom: null, done: null });
    expect(rig.settled.slice(1, 3).map(({ record }) => [record.outcome, record.done])).toEqual([["skipped", null], ["skipped", null]]);
  });

  test("a repeated turn changes nothing", () => {
    const rig = only();
    for (const move of alg) {
      rig.wait(80);
      const event = rig.makeMove(move);
      rig.feed(event);
      rig.feed(event);
    }
    expect(outcomes(rig)).toEqual(["correct"]);
    expect(rig.ended[0].record.moves).toEqual(alg);
  });

  test("other events are ignored, and cost nothing", () => {
    const rig = only();
    const before = rig.session;
    rig.feed({ ...rig.base(), type: "battery", percent: 50 });
    expect(rig.session).toBe(before);
  });

  test("an attempt with too many turns to save is given up", () => {
    const rig = only();
    for (let i = 0; i < MAX_TURNS; i++) rig.turn([(["R", "U", "F"] as const)[i % 3]], 50);
    expect(rig.ended[0]).toMatchObject({ invalidReason: "too-many-turns", record: { outcome: "invalid" } });
    expect(rig.view.prompt).toMatchObject({ number: 2 });
  });
});

describe("actions", () => {
  test("showing the algorithm marks this attempt only", () => {
    const rig = only();
    rig.act("show-algorithm");
    expect(rig.view.prompt).toMatchObject({ hinted: true });
    rig.turn(alg);
    expect(rig.ended[0].record).toMatchObject({ outcome: "correct", hinted: true });
    expect(rig.view.prompt).toMatchObject({ hinted: false });
  });

  test("skip ends the attempt and goes on from here", () => {
    const rig = Rig.started(cube, { cases: [A, B] });
    const { name } = rig.view.prompt!;
    rig.wait(3000);
    rig.act("skip");
    expect(rig.ended[0].record).toMatchObject({ outcome: "skipped", done: null, moves: [], moveMs: [], moveTiming: null, recallMs: null });
    expect(rig.ended[0].record.endedAt).toBe(new Date(WALL + 4000).toISOString());
    expect(rig.view.prompt!.name).not.toBe(name);
    rig.turn(["R", "U"]);
    rig.act("skip");
    expect(rig.ended[1].record).toMatchObject({ outcome: "skipped", done: "other", moves: ["R", "U"], executionMs: null, recallMs: 80 });
    rig.turn(turns(name));
    rig.wait(500);
    rig.turn(turns(rig.view.prompt!.name));
    expect(rig.ended.at(-1)!.record.outcome).toBe("correct");
  });

  test("retry prompts the same case again from here", () => {
    const rig = Rig.started(cube, { cases: names });
    const { name } = rig.view.prompt!;
    rig.act("retry");
    expect(rig.ended).toEqual([]);
    expect(rig.view.prompt).toMatchObject({ name, hinted: false });
    rig.act("show-algorithm");
    rig.turn(["R", "U"]);
    rig.act("retry");
    expect(rig.ended[0].record).toMatchObject({ outcome: "incorrect", done: "other", case: name });
    // The algorithm has still been seen.
    expect(rig.view.prompt).toMatchObject({ name, hinted: true });
    rig.turn(["R", "R'"]);
    rig.act("retry");
    expect(rig.ended[1].record).toMatchObject({ outcome: "skipped", done: null });
    rig.turn(turns(name));
    expect(rig.ended[2].record).toMatchObject({ outcome: "correct", case: name });
  });

  test("pause drops an attempt that had not begun, and resume starts from the state then", () => {
    const rig = only();
    rig.act("pause");
    expect(rig.view).toMatchObject({ phase: "paused", prompt: null });
    expect(nextCallAt(rig.session)).toBeNull();
    rig.turn(["R", "U", "F"]);
    rig.wait(60_000);
    rig.act("resume");
    expect(rig.ended).toEqual([]);
    expect(rig.view.prompt!.shownAtMs).toBe(rig.time);
    rig.turn(alg);
    expect(rig.ended[0].record).toMatchObject({ outcome: "correct", recallMs: 80 });
  });

  test("pause or stop part-way makes the attempt invalid, which is not a miss", () => {
    for (const [action, reason] of [["pause", "paused"], ["stop", "stopped"]] as const) {
      const rig = only();
      rig.turn(["R"]);
      rig.act(action);
      expect(rig.ended[0]).toMatchObject({ invalidReason: reason, record: { outcome: "invalid" } });
      expect(rig.session.chooser.missed).toEqual([]);
    }
  });

  test("resume waits for sync", () => {
    const rig = only();
    rig.act("pause");
    rig.connect("disconnected");
    rig.act("resume");
    expect(rig.view).toMatchObject({ phase: "waiting", waitingFor: "sync" });
    rig.connect();
    rig.snapshot();
    expect(rig.view.phase).toBe("recall");
  });

  test("stop waits a little for the last answer to be confirmed", () => {
    const rig = only();
    rig.turn(alg);
    rig.act("stop");
    expect(rig.view).toMatchObject({ phase: "stopped", unconfirmed: 1 });
    expect(rig.settled).toEqual([]);
    rig.wait(40);
    expect(rig.settled[0].record.outcome).toBe("correct");
    expect(nextCallAt(rig.session)).toBeNull();

    const silent = only({ answerMs: null });
    silent.turn(alg);
    silent.act("stop");
    silent.wait(1499);
    expect(silent.settled).toEqual([]);
    silent.wait(1);
    expect(silent.settled[0]).toMatchObject({ invalidReason: "unconfirmed", record: { outcome: "invalid" } });
    expect(silent.view.unconfirmed).toBe(0);
  });

  test("an action that makes no sense now does nothing", () => {
    const rig = new Rig(cube, { cases: [A] });
    const ignored = (...actions: SessionAction[]) => {
      for (const type of actions) expect(step(rig.session, { type, now: rig.now }).outputs, type).toEqual([]);
      const { phase } = rig.view;
      actions.forEach((type) => rig.act(type));
      expect(rig.view.phase).toBe(phase);
    };
    ignored("pause", "resume", "show-algorithm", "skip", "retry", "stop");
    rig.connect();
    rig.snapshot();
    rig.act("start");
    ignored("start", "resume");
    rig.act("pause");
    ignored("start", "pause", "skip", "retry", "show-algorithm");
    rig.act("stop");
    ignored("start", "pause", "resume", "skip", "retry", "show-algorithm", "stop");
  });

  test("a tap is not applied to a prompt that nobody has seen yet", () => {
    for (const action of ["skip", "retry", "show-algorithm"] as const) {
      const rig = Rig.started(cube, { cases: [A, B] });
      rig.turn(undo(turns(rig.view.prompt!.name)));
      rig.wait(510, true);
      rig.act(action);
      expect(outcomes(rig)).toEqual(["incorrect"]);
      expect(rig.view.prompt).toMatchObject({ number: 2, hinted: false });
    }
  });
});

describe("the time limit", () => {
  test("ends the attempt, and says what was done", () => {
    const rig = only({ settings: { timeLimitMs: 5000 } });
    rig.wait(4999);
    expect(rig.ended).toEqual([]);
    rig.wait(1);
    expect(rig.ended[0].record).toMatchObject({ outcome: "timeout", done: null, endedAt: new Date(WALL + 6000).toISOString() });
    rig.turn(["R", "U"]);
    rig.wait(5000);
    expect(rig.ended[1].record).toMatchObject({ outcome: "timeout", done: "other", moves: ["R", "U"] });
  });

  test("waits for the pause that would confirm a recovered attempt", () => {
    const rig = only({ settings: { timeLimitMs: 5000 } });
    const total = (FALSE_START.length + alg.length) * 80;
    rig.turn(FALSE_START);
    rig.wait(5000 - total - 100);
    rig.turn(alg);
    rig.wait(499);
    expect(rig.ended).toEqual([]);
    rig.wait(1);
    expect(rig.ended[0].record).toMatchObject({ outcome: "correct", recovered: true });

    const spoiled = only({ settings: { timeLimitMs: 5000 } });
    spoiled.turn(FALSE_START);
    spoiled.wait(5000 - total - 100);
    spoiled.turn(alg);
    spoiled.wait(300);
    spoiled.turn(["U"]);
    spoiled.wait(200);
    expect(spoiled.ended[0].record).toMatchObject({ outcome: "timeout" });
  });

  test("is off by default", () => {
    const rig = only();
    expect(nextCallAt(rig.session)).toBeNull();
    rig.wait(3_600_000);
    expect(rig.ended).toEqual([]);
  });
});

describe("choosing in a session", () => {
  const chosenAfter = (rig: Rig, count: number) => {
    const list: string[] = [];
    for (let i = 0; i < count; i++) {
      list.push(rig.view.prompt!.name);
      rig.turn(turns(rig.view.prompt!.name));
      rig.wait(200);
    }
    return list;
  };

  test("missed cases return sooner: wrong, timed out, skipped, or done with help", () => {
    const miss: Record<string, (rig: Rig) => void> = {
      wrong: (rig) => { rig.turn(undo(turns(rig.view.prompt!.name))); rig.wait(500); },
      timeout: (rig) => rig.wait(20_000),
      skipped: (rig) => rig.act("skip"),
      hinted: (rig) => { rig.act("show-algorithm"); rig.turn(turns(rig.view.prompt!.name)); },
    };
    for (const [how, run] of Object.entries(miss)) {
      const rig = Rig.started(cube, { cases: names, settings: { timeLimitMs: 20_000 } });
      const { name } = rig.view.prompt!;
      run(rig);
      expect(chosenAfter(rig, 5).indexOf(name), how).toBe(4);
    }
  });

  test("a recovered or invalid attempt is not a miss", () => {
    const rig = Rig.started(cube, { cases: names });
    const { name } = rig.view.prompt!;
    rig.turn(FALSE_START);
    rig.wait(300);
    rig.turn(turns(name));
    rig.wait(500);
    expect(rig.ended[0].record.recovered).toBe(true);
    const second = rig.view.prompt!.name;
    rig.connect("disconnected");
    rig.connect();
    rig.snapshot();
    const next = chosenAfter(rig, 6);
    expect(next).not.toContain(name);
    expect(next).not.toContain(second);
  });
});

describe("time", () => {
  test("being called late gives the same result", () => {
    const run = (asleep: boolean) => {
      const rig = only();
      rig.turn(FALSE_START);
      rig.wait(400, asleep);
      rig.turn(alg, 80);
      rig.wait(700, asleep);
      rig.input({ type: "tick", now: rig.now });
      return rig.ended;
    };
    expect(run(true)).toEqual(run(false));
    expect(run(true)[0].record.recovered).toBe(true);
  });

  test("turns that were waiting to be handled are not a pause", () => {
    const rig = only();
    rig.turn(["U"]);
    const events = alg.map((move) => {
      rig.time += 80;
      return rig.makeMove(move);
    });
    rig.time += 700;
    events.forEach((event) => rig.feed(event));
    rig.wait(0);
    // Without a pause after the stray turn, the algorithm does not count.
    expect(rig.ended).toEqual([]);
    expect(rig.view.did).toBe("other");
  });

  test("a prompt counts from when it was shown, and a turn before that has no recall time", () => {
    const rig = only();
    const events = [...alg, ...alg].map((move) => {
      rig.time += 80;
      return rig.makeMove(move);
    });
    rig.time += 100;
    events.forEach((event) => rig.feed(event));
    expect(rig.ended[1].record).toMatchObject({ outcome: "correct", recallMs: null, recallTiming: null, executionMs: (alg.length - 1) * 80 });
  });

  test("a clock that goes back for a moment does not look like a pause", () => {
    const rig = only();
    rig.wait(6000);
    rig.input({ type: "tick", now: rig.now });
    rig.input({ type: "tick", now: { hostMs: rig.time - 5000, wallMs: WALL } });
    rig.feed({ ...rig.makeMove("U"), hostReceivedMs: rig.time - 4000 });
    rig.turn(alg);
    rig.wait(500);
    expect(rig.ended).toEqual([]);
    expect(rig.view.did).toBe("other");
  });

  test("says when to call next", () => {
    const rig = only({ settings: { timeLimitMs: 9000 } });
    expect(nextCallAt(rig.session)).toBe(10_000);
    rig.turn(["R"]);
    expect(nextCallAt(rig.session)).toBe(rig.time + 150);
    rig.wait(150);
    expect(nextCallAt(rig.session)).toBe(rig.time + 350);
    rig.wait(350);
    expect(nextCallAt(rig.session)).toBe(10_000);
  });

  test("the same inputs give the same outputs, and never change an earlier session", () => {
    const rig = Rig.started(cube, { cases: names, settings: { timeLimitMs: 20_000 }, seed: 8 });
    const first = JSON.stringify(rig.view);
    const kept = rig.session;
    const next = random(8);
    for (let i = 0; i < 60; i++) {
      const moves = turns(rig.view.prompt!.name);
      if (next() < 0.3) rig.turn(FALSE_START.slice(0, 1 + Math.floor(next() * 3)));
      rig.wait(next() * 1000);
      rig.turn(next() < 0.2 ? undo(moves) : moves, 20 + next() * 100);
      rig.wait(next() * 1500);
    }
    expect(new Set(outcomes(rig)).size).toBeGreaterThan(1);
    let session = new Rig(cube, { cases: names, settings: { timeLimitMs: 20_000 }, seed: 8 }).session;
    const outputs = rig.inputs.flatMap((input) => {
      const result = step(session, input);
      session = result.session;
      return result.outputs;
    });
    expect(outputs).toEqual(rig.outputs);
    expect(JSON.stringify(new Rig(cube, { cases: [A] }).view)).toContain("idle");
    rig.session = kept;
    expect(JSON.stringify(rig.view)).toBe(first);
  });
});

test("the made-up algorithms do their pairs", () => {
  const start = scramble(cube, random(3));
  for (const [name, text] of corners) {
    const end = applyMoves(start, turnsOf(text));
    expect(toFacelets(end), name).toBe(toFacelets(afterPair(cube, start, pairOfCase(name), WHITE_GREEN)));
  }
});
