import { describe, expect, test } from "vitest";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMove, applyMoves, loadCube, toFacelets } from "../src/cube/state";
import { inverseCase, pairOfCase } from "../src/training/cases";
import { seededRandom } from "../src/training/choose";
import { MAX_TURNS, createSession, nextCallAt, step, type PromptAction, type SessionControl } from "../src/training/session";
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
        putBack: 0,
        record: {
          number: 1,
          case: A,
          algorithmId: "an id",
          promptedAt: new Date(WALL + 1000).toISOString(),
          endedAt: new Date(WALL + rig.time).toISOString(),
          outcome: "correct",
          invalidReason: null,
          recovered: false,
          recoveredFrom: null,
          hinted: false,
          recallMs: 2080,
          recallTiming: "host",
          executionMs,
          done: A,
          leadIn: [],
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

  test("a pause as long as the longest one measured inside an algorithm names nothing, with the default settings", () => {
    const rig = Rig.started(cube, { cases: [A, B], seed: 3, settings: { judgeMs: DEFAULT_SETTINGS.judgeMs } });
    const { name } = rig.view.prompt!;
    // Up to there it is another pair.
    const other = turns(name === A ? B : A);
    rig.turn(other);
    rig.wait(864);
    expect(rig.view).toMatchObject({ phase: "execution", did: null, prompt: { number: 1 } });
    rig.turn([...undo(other), ...turns(name)]);
    expect(rig.ended).toMatchObject([{ record: { outcome: "correct", recovered: false } }]);
  });

  test("another pair is named", () => {
    const rig = only();
    rig.turn(turns(B));
    rig.wait(1500);
    expect(rig.ended[0].record).toMatchObject({ outcome: "incorrect", case: A, done: B });
  });

  test("with one case, another pair is only named after a longer pause", () => {
    const rig = only();
    rig.turn(turns(B));
    rig.wait(1499);
    expect(rig.ended).toEqual([]);
    expect(rig.view.did).toBeNull();
    rig.wait(1);
    expect(rig.ended[0].record).toMatchObject({ outcome: "incorrect", done: B, endedAt: new Date(WALL + rig.time - 1500).toISOString() });
    expect(nextCallAt(rig.session)).toBeNull();
    const quick = only({ settings: { judgeRepeatedMs: 700 } });
    quick.turn(turns(B));
    quick.wait(700);
    expect(outcomes(quick)).toEqual(["incorrect"]);
    // An algorithm that happens to pass through B, with a pause just there.
    const slow = only();
    slow.turn(turns(B));
    slow.wait(1400);
    slow.turn([...undo(turns(B)), ...alg]);
    expect(outcomes(slow)).toEqual(["correct"]);
  });

  test("an attempt begun before that longer pause is over is not judged for it", () => {
    const rig = only();
    rig.turn(turns(B));
    rig.wait(600);
    rig.act("skip");
    rig.wait(2000);
    expect(outcomes(rig)).toEqual(["skipped"]);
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
    // They were all put back.
    expect(rig.ended[0].record).toMatchObject({ leadIn: ["R", "U", "U'", "R'"], moves: alg });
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
    expect(rig.ended[1]).toMatchObject({ record: { leadIn: ["U", "U'"], moves: alg } });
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
    other.wait(1500);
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
    expect(rig.ended[1]).toMatchObject({ record: { leadIn: ["R", "L", "L'", "R'"], moves: alg, recoveredFrom: null } });
    expect(rig.ended[1].record.recallMs).toBe(rig.time - shown - (alg.length - 1) * 80);
  });

  test("do not count after a pause either, but only the pair shows that they were put back", () => {
    for (const [before, between] of [[150, 30], [30, 150]]) {
      const rig = only();
      rig.turn(alg);
      rig.turn(["R"], before);
      rig.turn(["R'"], between);
      rig.turn(alg);
      expect(rig.view.phase).toBe("recall");
      expect(rig.ended[1]).toMatchObject({ putBack: 2, record: { leadIn: ["R", "R'"], moves: alg, recallMs: before + between + 80, executionMs: (alg.length - 1) * 80 } });
    }
  });

  test("nor at the start of a session, where there was no match", () => {
    const rig = only();
    rig.turn(["R", "R'", ...alg], 30);
    expect(rig.ended[0]).toMatchObject({ record: { leadIn: ["R", "R'"], moves: alg, recallMs: 90 } });
  });

  test("put back again and again, with thinking in between: only the pair is timed, and the recall ends where it begins", () => {
    const rig = only();
    const start = rig.truth;
    const shown = rig.view.prompt!.shownAtMs;
    rig.turn(["U"]);
    rig.wait(300);
    rig.turn(["U'"]);
    rig.wait(2000);
    rig.turn(["R", "F", "F'", "R'"]);
    rig.wait(400);
    rig.turn(alg);
    const executionMs = (alg.length - 1) * 80;
    expect(rig.ended).toHaveLength(1);
    expect(rig.ended[0]).toMatchObject({
      putBack: 6,
      record: {
        outcome: "correct", recovered: false, recoveredFrom: null, leadIn: ["U", "U'", "R", "F", "F'", "R'"], moves: alg,
        recallMs: rig.time - executionMs - shown, executionMs, moveMs: alg.map((_, i) => i * 80), startFacelets: toFacelets(start),
      },
    });
  });

  test("put back before another pair: that one is timed alone too, and can still be undone turn by turn", () => {
    const rig = Rig.started(cube, { cases: names, seed: 5 });
    rig.turn(["U", "U'"]);
    rig.wait(1000);
    const wrong = undo(turns(rig.view.prompt!.name));
    rig.turn(wrong);
    rig.wait(500);
    expect(rig.ended[0].record).toMatchObject({ outcome: "incorrect", leadIn: ["U", "U'"], moves: wrong, executionMs: (wrong.length - 1) * 80 });
    rig.turn(undo(wrong));
    expect(rig.view.undone).not.toBeNull();
  });

  test("an attempt that did no pair keeps every turn, and so does one after a false start", () => {
    const rig = only();
    rig.turn(["U", "U'", "R"]);
    rig.act("skip");
    expect(rig.ended[0]).toMatchObject({ putBack: 0, record: { outcome: "skipped", leadIn: [], moves: ["U", "U'", "R"] } });
    rig.turn(["U", "U'", ...FALSE_START]);
    rig.wait(400);
    rig.turn(alg);
    rig.wait(500);
    const { length } = FALSE_START;
    expect(rig.ended[1]).toMatchObject({ putBack: 0, record: { recovered: true, recoveredFrom: 2 + length, moves: ["U", "U'", ...FALSE_START, ...alg] } });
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

/** The inverse of the case asked for, judged. Gives the turns made. */
function mistake(rig: Rig): QuarterTurn[] {
  const wrong = undo(turns(rig.view.prompt!.name));
  rig.turn(wrong);
  rig.wait(500);
  expect(outcomes(rig)).toEqual(["incorrect"]);
  return wrong;
}

describe("undoing a mistake", () => {
  test("does not count, and the prompt's recall starts again", () => {
    for (const besideInverse of [false, true]) {
      const rig = Rig.started(cube, { cases: names, settings: { besideInverse, timeLimitMs: 8000 }, seed: 5 });
      const start = rig.truth;
      const wrong = mistake(rig);
      const { name } = rig.view.prompt!;
      rig.wait(1000);
      rig.turn(undo(wrong));
      expect(toFacelets(rig.truth)).toBe(toFacelets(start));
      const undone = rig.time;
      expect(rig.view).toMatchObject({ phase: "recall", did: null, prompt: { number: 2, name, shownAtMs: undone } });
      rig.wait(2500);
      expect(rig.ended).toHaveLength(1);
      expect(rig.session.chooser.missed.map((m) => m.name)).not.toContain(name);
      expect(nextCallAt(rig.session)).toBe(undone + 8000);
      rig.turn(turns(name));
      expect(rig.ended[1]).toMatchObject({
        number: 2,
        record: {
          number: 2, leadIn: undo(wrong), outcome: "correct", recovered: false, recallMs: 2580, moves: turns(name),
          promptedAt: new Date(WALL + undone).toISOString(), startFacelets: toFacelets(start),
        },
      });
    }
  });

  test("with a pause part-way, or with turns after it that cancel out", () => {
    const rig = Rig.started(cube, { cases: names, seed: 5 });
    const back = undo(mistake(rig));
    rig.turn(back.slice(0, 5));
    rig.wait(2000);
    expect(rig.view.did).toBe("other");
    rig.turn([...back.slice(5), "R", "R'"]);
    expect(rig.view).toMatchObject({ phase: "recall", did: null });
    rig.turn(turns(rig.view.prompt!.name));
    expect(rig.ended[1]).toMatchObject({ record: { leadIn: [...back, "R", "R'"], outcome: "correct", recovered: false } });
  });

  /** Turns that change nothing, though they do not cancel out one by one. */
  const NOTHING: QuarterTurn[] = Array.from({ length: 6 }, () => ["R", "U", "R'", "U'"] as const).flat();

  test("doing the inverse of the prompt is another mistake, even if it leads back there", () => {
    for (const pair of [false, true]) {
      const rig = Rig.started(cube, { cases: pair ? [A, inverseCase(A)] : names, settings: { besideInverse: true }, seed: 5 });
      const asked = rig.view.prompt!.name;
      const start = rig.truth;
      const wrong = mistake(rig);
      expect(rig.view.prompt!.name).toBe(inverseCase(asked));
      // Another algorithm for the first case, with a pause in it.
      const other = [...NOTHING, ...undo(wrong)];
      rig.turn(other.slice(0, 26));
      rig.wait(1000);
      rig.turn(other.slice(26));
      expect(toFacelets(rig.truth)).toBe(toFacelets(start));
      expect(rig.view).toMatchObject({ phase: "execution", undone: null, prompt: { number: 2 } });
      rig.wait(500);
      expect(rig.ended[1].record).toMatchObject({ outcome: "incorrect", case: inverseCase(asked), done: asked, leadIn: NOTHING, moves: undo(wrong) });
      // With two cases the third prompt can be the first case again, and then this does it.
      if (pair) continue;
      // Both can still be undone, the last one first.
      rig.turn(undo(other));
      expect(rig.view.undone).not.toBeNull();
      expect(rig.view.phase).toBe("recall");
      rig.turn(undo(wrong));
      expect(toFacelets(rig.truth)).toBe(toFacelets(start));
      expect(rig.view).toMatchObject({ phase: "recall", undone: { atMs: rig.time }, prompt: { number: 3 } });
    }
  });

  test("so is it if the prompt is what was done by mistake", () => {
    const seen = new Set<boolean>();
    for (let seed = 1; seed <= 20; seed++) {
      const rig = Rig.started(cube, { cases: [A, B, "UFR>DFL>UBR"], seed });
      const did = rig.view.prompt!.name === A ? B : A;
      rig.turn(turns(did));
      rig.wait(500);
      const { name } = rig.view.prompt!;
      const back = [...NOTHING, ...undo(turns(did))];
      rig.turn(back);
      seen.add(name === did);
      if (name === did) {
        rig.wait(500);
        expect(rig.ended[1].record).toMatchObject({ outcome: "incorrect", case: did, done: inverseCase(did), leadIn: NOTHING, moves: undo(turns(did)) });
      } else {
        expect(rig.view).toMatchObject({ phase: "recall", undone: { atMs: rig.time, maybeMistake: false } });
      }
    }
    expect(seen.size).toBe(2);
  });

  test("the mistake's own turns backwards are always forgiven, and the view and the record show it", () => {
    const rig = Rig.started(cube, { cases: names, settings: { besideInverse: true }, seed: 5 });
    const back = undo(mistake(rig));
    expect(rig.view).toMatchObject({ undone: null, prompt: { number: 2 } });
    rig.wait(1000);
    rig.turn(back.slice(0, 3));
    rig.wait(700);
    rig.turn(["R", "R'", ...back.slice(3)]);
    const undone = { atMs: rig.time, maybeMistake: true };
    expect(rig.view).toMatchObject({ phase: "recall", undone, prompt: { number: 2, shownAtMs: rig.time } });
    rig.wait(3000);
    expect(rig.view.undone).toEqual(undone);
    rig.turn(turns(rig.view.prompt!.name));
    expect(outcomes(rig)).toEqual(["incorrect", "correct"]);
    expect(rig.ended[1].record.leadIn).toEqual([...back.slice(0, 3), "R", "R'", ...back.slice(3)]);
    expect(rig.view.undone).toBeNull();
  });

  test("several mistakes in a row can be undone, each from where it began", () => {
    for (const besideInverse of [false, true]) {
      const rig = Rig.started(cube, { cases: names, settings: { besideInverse }, seed: 5 });
      const start = rig.truth;
      const made: QuarterTurn[][] = [];
      for (let i = 0; i < 3; i++) {
        made.push([...(i ? NOTHING : []), ...undo(turns(rig.view.prompt!.name))]);
        rig.turn(made[i]);
        rig.wait(500);
        expect(rig.ended).toHaveLength(i + 1);
      }
      rig.turn(undo(made[2]));
      rig.wait(700);
      rig.turn([...undo(made[1]), ...undo(made[0])]);
      expect(toFacelets(rig.truth)).toBe(toFacelets(start));
      rig.wait(2000);
      rig.turn(turns(rig.view.prompt!.name));
      expect(outcomes(rig)).toEqual(["incorrect", "incorrect", "incorrect", "correct"]);
      expect(rig.ended[3].record).toMatchObject({ leadIn: undo(made.flat()), startFacelets: toFacelets(start), recovered: false, recallMs: 2080 });
    }
  });

  test("of very many mistakes in a row, the last ten can be undone", () => {
    const rig = Rig.started(cube, { cases: names, seed: 5 });
    const made: QuarterTurn[][] = [];
    for (let i = 0; i < 12; i++) {
      made.push(undo(turns(rig.view.prompt!.name)));
      rig.turn(made[i]);
      rig.wait(500);
    }
    for (let i = 11; i >= 2; i--) rig.turn(undo(made[i]));
    expect(rig.view.phase).toBe("recall");
    rig.turn(undo(made[1]));
    expect(rig.view.phase).toBe("execution");
  });

  test("turns made in between have to be undone too, if the prompt could be another mistake", () => {
    for (const how of ["skip", "pause"] as const) {
      let count = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const rig = Rig.started(cube, { cases: [A, inverseCase(A)], seed });
        const asked = rig.view.prompt!.name;
        const wrong = mistake(rig);
        if (how === "skip") { rig.turn(["F"]); rig.act("skip"); }
        else { rig.act("pause"); rig.turn(["F"]); rig.act("resume"); }
        if (rig.view.prompt!.name === asked) continue;
        count++;
        rig.turn(["F'", ...undo(wrong)]);
        expect(rig.view, how).toMatchObject({ phase: "recall", undone: { atMs: rig.time, maybeMistake: true } });
      }
      expect(count).toBeGreaterThan(0);
    }
  });

  test("undoing a skipped or timed-out attempt is not forgiven", () => {
    for (const how of ["skipped", "timeout"]) {
      const rig = Rig.started(cube, { cases: names, settings: { timeLimitMs: 5000 }, seed: 5 });
      rig.turn(["R", "U"]);
      if (how === "skipped") rig.act("skip");
      else rig.wait(4900);
      expect(outcomes(rig)).toEqual([how]);
      rig.turn(["U'", "R'"]);
      expect(rig.view).toMatchObject({ phase: "execution", undone: null });
    }
  });

  test("is only forgiven once, and not after something was done right", () => {
    const rig = Rig.started(cube, { cases: names, seed: 5 });
    const wrong = mistake(rig);
    rig.turn([...undo(wrong), ...wrong]);
    rig.wait(500);
    expect(rig.ended[1].record).toMatchObject({ outcome: "incorrect", moves: wrong });

    const right = Rig.started(cube, { cases: names, seed: 5 });
    const first = mistake(right);
    const second = turns(right.view.prompt!.name);
    right.turn(second);
    right.wait(500);
    right.turn([...undo(second), ...undo(first)]);
    expect(right.view.phase).toBe("execution");
  });

  test("leaves nothing of what came before it", () => {
    const rig = Rig.started(cube, { cases: names, seed: 5 });
    const wrong = mistake(rig);
    const { name } = rig.view.prompt!;
    rig.turn(["R"]);
    rig.wait(200);
    rig.turn(["R'", ...undo(wrong)]);
    // This does the case from where that rest was, but there has been no rest since.
    rig.turn([...wrong, "R", ...turns(name)]);
    rig.wait(500);
    expect(rig.ended).toHaveLength(1);
    expect(rig.view.did).toBe("other");
  });

  test("ends there: turning away and back again after a rest does not start the recall again", () => {
    for (const whilePaused of [false, true]) {
      const rig = Rig.started(cube, { cases: names, seed: 5 });
      const back = undo(mistake(rig));
      if (whilePaused) rig.act("pause");
      rig.turn(back);
      if (whilePaused) rig.act("resume");
      const { name, shownAtMs } = rig.view.prompt!;
      rig.wait(300);
      rig.turn(["R", "R'"]);
      expect(rig.view.prompt).toMatchObject({ name, shownAtMs });
      rig.turn(turns(name));
      expect(rig.ended[1]).toMatchObject({ putBack: 2, record: { leadIn: [...back, "R", "R'"], outcome: "correct", moves: turns(name) } });
    }
  });

  test("is forgiven after a skip, a retry, or a pause with the undoing in it", () => {
    for (const act of ["skip", "retry", "pause"] as const) {
      const rig = Rig.started(cube, { cases: names, seed: 5 });
      const back = undo(mistake(rig));
      rig.act(act);
      if (act === "pause") rig.turn(back);
      rig.act("resume");
      if (act !== "pause") rig.turn(back);
      rig.wait(1000);
      expect(rig.view.phase, act).toBe("recall");
      rig.turn(turns(rig.view.prompt!.name));
      expect(rig.ended.at(-1)!.record, act).toMatchObject({ outcome: "correct", recovered: false });
    }
  });

  test("is accepted if it is what was asked, because it cannot be told from doing it", () => {
    const rig = only();
    rig.turn(undo(alg));
    rig.wait(1500);
    expect(outcomes(rig)).toEqual(["incorrect"]);
    rig.turn(alg);
    expect(rig.ended[1].record).toMatchObject({ outcome: "correct", recovered: false, moves: alg });
  });

  test("an algorithm that only passes through that state still counts from its start", () => {
    for (const pause of [0, 200]) {
      const rig = Rig.started(cube, { cases: names, seed: 5 });
      const wrong = mistake(rig);
      const start = rig.truth;
      const { name } = rig.view.prompt!;
      rig.turn(undo(wrong));
      rig.wait(pause);
      // A hint after the undoing counts too.
      rig.act("show-algorithm");
      rig.turn(["R", "R'", ...wrong, ...turns(name)]);
      rig.wait(500);
      if (pause === 0) {
        expect(rig.ended[1]).toMatchObject({
          record: {
            leadIn: [...undo(wrong), "R", "R'", ...wrong], outcome: "correct", recovered: false, hinted: true, startFacelets: toFacelets(start),
            moves: turns(name),
          },
        });
      } else {
        // Then it was undone, and what came after is something else.
        expect(rig.ended).toHaveLength(1);
      }
    }
  });
});

describe("turns that are in no attempt", () => {
  test("go to the next one, also after a prompt that was dropped, but not from before the start", () => {
    const rig = new Rig(cube, { cases: names, seed: 5 });
    rig.connect();
    rig.snapshot();
    rig.turn(["U"]);
    rig.act("start");
    const wrong = mistake(rig);
    expect(rig.ended[0].record.leadIn).toEqual([]);
    rig.turn(undo(wrong));
    // Each of these drops the prompt that they were forgiven for.
    rig.act("retry");
    expect(rig.view.undone).toBeNull();
    rig.act("retry-last");
    rig.turn(turns(rig.view.prompt!.name));
    expect(rig.ended[1].record).toMatchObject({ number: 4, outcome: "correct", leadIn: undo(wrong) });
    rig.act("pause");
    rig.turn(["R", "U"]);
    rig.act("resume");
    rig.turn(turns(rig.view.prompt!.name));
    expect(rig.ended[2].record).toMatchObject({ number: 6, outcome: "correct", leadIn: ["R", "U"] });
    rig.turn(turns(rig.view.prompt!.name));
    expect(rig.ended[3].record).toMatchObject({ number: 7, leadIn: [] });
  });

  test("are saved if practice pauses or stops just after them", () => {
    for (const [action, invalidReason] of [["pause", "paused"], ["stop", "stopped"]] as const) {
      const rig = Rig.started(cube, { cases: names, seed: 5 });
      const wrong = mistake(rig);
      rig.turn(undo(wrong));
      rig.act("retry");
      rig.act(action);
      rig.wait(100);
      expect(rig.settled[1].record).toMatchObject({ number: 3, outcome: "invalid", invalidReason, leadIn: undo(wrong), moves: [], recallMs: null });
      expect(rig.view.phase).toBe(invalidReason);
    }
  });

  test("are not joined across a break, and only the last of very many are kept", () => {
    const rig = only();
    rig.act("pause");
    rig.turn(["R"]);
    rig.connect("disconnected");
    rig.connect();
    rig.snapshot();
    rig.act("resume");
    rig.turn(alg);
    expect(rig.ended[0].record.leadIn).toEqual([]);
    rig.act("pause");
    rig.turn(["F", ...Array<QuarterTurn>(MAX_TURNS).fill("R")], 10);
    expect(rig.session.loose).toHaveLength(MAX_TURNS);
    rig.act("resume");
    rig.turn(alg);
    expect(rig.ended[1].record).toMatchObject({ outcome: "correct", leadIn: Array(MAX_TURNS).fill("R") });
  });

  test("are not part of an algorithm that passes through where a mistake began", () => {
    const rig = Rig.started(cube, { cases: names, seed: 5 });
    const first = mistake(rig);
    rig.act("pause");
    rig.turn(["F"]);
    rig.act("resume");
    const asked = rig.view.prompt!.name;
    const through: QuarterTurn[] = ["F'", ...undo(first)];
    rig.turn([...through, "R", "R'", ...undo(through), ...turns(asked)]);
    expect(rig.ended[1].record).toMatchObject({ outcome: "correct", leadIn: ["F", ...through, "R", "R'", ...undo(through)], moves: turns(asked) });
  });

  test("nor of one that passes through where two began", () => {
    const rig = Rig.started(cube, { cases: names, seed: 5 });
    const wrong = mistake(rig);
    const second = undo(turns(rig.view.prompt!.name));
    rig.turn(second);
    rig.wait(500);
    const away = [...undo(second), ...undo(wrong), ...wrong, ...second];
    const moves = turns(rig.view.prompt!.name);
    rig.turn([...away, ...moves]);
    expect(rig.ended[2].record).toMatchObject({ outcome: "correct", leadIn: away, moves });
  });
});

describe("asking the cube for proof", () => {
  test("happens after every attempt, so a drop soon after costs none of them", () => {
    const end: Record<string, (rig: Rig) => void> = {
      correct: (rig) => rig.turn(turns(rig.view.prompt!.name)),
      incorrect: (rig) => { rig.turn(undo(turns(rig.view.prompt!.name))); rig.wait(500); },
      skipped: (rig) => { rig.turn(["R"]); rig.act("skip"); },
      timeout: (rig) => { rig.turn(["R"]); rig.wait(4920); },
    };
    for (const [outcome, run] of Object.entries(end)) {
      const rig = Rig.started(cube, { cases: names, settings: { timeLimitMs: 5000 } });
      run(rig);
      expect(outcomes(rig)).toEqual([outcome]);
      expect(rig.outputs.at(-1)).toEqual({ type: "request-facelets" });
      rig.wait(100);
      expect(rig.settled, outcome).toEqual(rig.ended);
      rig.wait(1000);
      expect(rig.requests, outcome).toBeLessThanOrEqual(2);
      rig.connect("disconnected");
      expect(rig.settled[0].record.outcome).toBe(outcome);
    }
  });

  test("at a rest shows that the last turn was lost, before more is wasted", () => {
    const rig = only();
    rig.turn(alg.slice(0, -1));
    rig.wait(80);
    rig.makeMove(alg.at(-1)!);
    rig.wait(150);
    expect(rig.view.waitingFor).toBe("late-moves");
    rig.wait(2000);
    expect(rig.ended[0].record).toMatchObject({ outcome: "invalid", invalidReason: "moves-missing" });
    rig.turn(alg);
    expect(rig.ended[1].record.outcome).toBe("correct");
  });

  test("happens once for a slow attempt, and again only after longer pauses", () => {
    const rig = only({ answerMs: null });
    rig.turn(alg.slice(0, 5), 300);
    rig.wait(400);
    expect(rig.requests).toBe(1);
    rig.wait(100);
    expect(rig.requests).toBe(2);
    rig.wait(5000);
    expect(rig.requests).toBe(2);
    const quick = only({ answerMs: null });
    quick.turn(alg.slice(0, 5));
    quick.wait(5000);
    expect(quick.requests).toBe(1);
    // Nothing to ask at a rest if the cube has already sent this very state.
    rig.snapshot();
    const known = only();
    known.turn(alg);
    known.wait(3000);
    expect(known.requests).toBe(1);
  });

  test("happens when pausing or stopping with something unconfirmed, once", () => {
    for (const action of ["pause", "stop"] as const) {
      const rig = only({ answerMs: null });
      rig.turn(alg);
      expect(rig.requests).toBe(1);
      rig.act(action);
      expect(rig.requests, action).toBe(2);
      const nothing = only();
      nothing.act(action);
      expect(nothing.requests, action).toBe(0);
    }
  });

  test("the view says when the cube has stopped confirming", () => {
    const rig = only({ answerMs: null });
    for (const [i, notConfirming] of [false, false, true].entries()) {
      rig.turn(alg);
      rig.wait(1000);
      expect(rig.view).toMatchObject({ unconfirmed: i + 1, notConfirming });
    }
    rig.snapshot();
    expect(rig.view).toMatchObject({ unconfirmed: 0, notConfirming: false });
  });
});

describe("turns that arrive in a bunch", () => {
  test("still show a rest, by the cube's own times", () => {
    for (const [pause, count] of [[400, 1], [149, 0]]) {
      const rig = only();
      rig.time += 80;
      const events = [rig.makeMove("R")];
      rig.time += pause;
      alg.forEach((move, i) => {
        if (i) rig.time += 80;
        events.push(rig.makeMove(move));
      });
      rig.time += 1000;
      events.forEach((event) => rig.feed({ ...event, hostReceivedMs: rig.time }));
      rig.wait(500);
      expect(rig.ended).toHaveLength(count);
      if (count) expect(rig.ended[0].record).toMatchObject({ outcome: "correct", recovered: true, recoveredFrom: 1 });
    }
  });

  test("a rest after a match ends its lead-in, even if only the cube's times show it", () => {
    const rig = only();
    rig.turn(alg);
    const events = [rig.makeMove("R")];
    rig.time += 200;
    events.push(rig.makeMove("R'"));
    events.forEach((event) => rig.feed({ ...event, hostReceivedMs: rig.time }));
    rig.turn(alg);
    expect(rig.ended[1]).toMatchObject({ putBack: 2, record: { leadIn: ["R", "R'"], moves: alg } });
  });
});

describe("events that are lost, late or corrected", () => {
  test("a lost turn makes the attempt invalid, and the next starts from the cube's own state", () => {
    const rig = only();
    rig.turn(alg.slice(0, 3));
    rig.makeMove(alg[3]);
    rig.turn(alg.slice(4));
    expect(rig.ended).toHaveLength(1);
    expect(rig.ended[0]).toMatchObject({ record: { outcome: "invalid", invalidReason: "moves-missing", done: null, executionMs: null } });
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
    expect(rig.ended[0]).toMatchObject({ record: { outcome: "invalid", invalidReason: "disconnected" } });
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
    rig.wait(1999);
    expect(rig.ended).toEqual([]);
    rig.wait(1);
    expect(rig.ended[0]).toMatchObject({ record: { outcome: "invalid", invalidReason: "moves-missing", moves: [] } });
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
      number: 1, record: { outcome: "invalid", invalidReason: "state-corrected", done: null, executionMs: null, moves: alg },
    });
    // Nothing was turned in the second one, so the last that was done is the first.
    expect(rig.view.last).toEqual(rig.settled[0]);
    // The next one was prompted from a wrong state, so it goes too.
    expect(rig.settled[1]).toMatchObject({ number: 2, record: { invalidReason: "state-corrected" } });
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
    expect(rig.view.last).toMatchObject({ number: 1, record: { outcome: "invalid", invalidReason: "state-corrected" } });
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
    expect(rig.settled.map(({ record }) => record.invalidReason)).toEqual(["unconfirmed", null, null, "disconnected"]);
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

  test("what was due before turns that were awaited is done first", () => {
    // The time limit passed while waiting for them, but so did the wait, and it came first.
    const rig = only({ answerMs: null });
    const late = rig.makeMove("R");
    rig.snapshot();
    rig.wait(2100, true);
    rig.feed({ ...late, hostReceivedMs: rig.time });
    expect(rig.ended[0].record).toMatchObject({ outcome: "invalid", invalidReason: "moves-missing", moves: [] });
  });

  test("of very many rests, the newest are remembered", () => {
    const rig = only();
    // Each leaves another state behind.
    for (let i = 0; i < 60; i++) rig.turn([(["R", "U", "F"] as const)[i % 3]], 200);
    rig.wait(200);
    rig.turn(alg);
    rig.wait(500);
    expect(rig.ended[0].record).toMatchObject({ outcome: "correct", recovered: true, recoveredFrom: 60 });
  });

  test("an attempt with too many turns to save is given up", () => {
    const rig = only();
    for (let i = 0; i < MAX_TURNS; i++) rig.turn([(["R", "U", "F"] as const)[i % 3]], 50);
    expect(rig.ended[0]).toMatchObject({ record: { outcome: "invalid", invalidReason: "too-many-turns" } });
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
    const rig = Rig.started(cube, { cases: names });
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
      expect(rig.ended[0]).toMatchObject({ record: { outcome: "invalid", invalidReason: reason } });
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
    expect(silent.settled[0]).toMatchObject({ record: { outcome: "invalid", invalidReason: "unconfirmed" } });
    expect(silent.view.unconfirmed).toBe(0);
  });

  test("an action that makes no sense now does nothing", () => {
    const rig = new Rig(cube, { cases: [A] });
    const ignored = (...actions: (SessionControl | PromptAction)[]) => {
      for (const type of actions) expect(step(rig.session, { type, prompt: 0, now: rig.now }).outputs, type).toEqual([]);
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

  test("a tap about a prompt that is no longer shown does nothing", () => {
    for (const action of ["skip", "retry", "show-algorithm", "retry-last"] as const) {
      for (const late of [false, true]) {
        const rig = Rig.started(cube, { cases: [A, B] });
        rig.turn(undo(turns(rig.view.prompt!.name)));
        rig.wait(510, late);
        rig.act(action, 1);
        expect(outcomes(rig)).toEqual(["incorrect"]);
        expect(rig.view.prompt).toMatchObject({ number: 2, hinted: false });
      }
    }
  });

  test("retry repeats the case once, not for ever", () => {
    const rig = Rig.started(cube, { cases: names });
    const { name } = rig.view.prompt!;
    rig.act("retry");
    rig.turn(turns(name));
    expect(rig.view.prompt!.name).not.toBe(name);
  });

  test("pause and stop work while waiting for sync", () => {
    for (const [action, phase] of [["pause", "paused"], ["stop", "stopped"]] as const) {
      const rig = only();
      rig.connect("disconnected");
      expect(rig.view.phase).toBe("waiting");
      rig.act(action);
      expect(rig.view.phase).toBe(phase);
      rig.connect();
      rig.snapshot();
      expect(rig.view).toMatchObject({ phase, prompt: null });
    }
  });

  test("the case just failed can be tried again, and the one shown comes after it", () => {
    const rig = Rig.started(cube, { cases: names, seed: 4 });
    const failed = rig.view.prompt!.name;
    expect(rig.view.canRetryLast).toBe(false);
    rig.act("show-algorithm");
    const back = undo(mistake(rig));
    const next = rig.view.prompt!.name;
    expect(rig.view.canRetryLast).toBe(true);
    rig.act("retry-last");
    expect(rig.view).toMatchObject({ canRetryLast: false, prompt: { number: 3, name: failed, hinted: true } });
    // Once is enough.
    rig.act("retry-last");
    expect(rig.view.prompt!.number).toBe(3);
    rig.act("skip");
    expect(rig.view.prompt!.name).toBe(next);
    // Nothing was said of the prompt that was put off.
    expect(rig.ended.map(({ number }) => number)).toEqual([1, 3]);
    expect(back.length).toBeGreaterThan(0);
  });

  test("the one put off still comes next after a retry or a pause, with its hint", () => {
    for (const before of ["retry", "show-algorithm", null] as const) {
      for (const after of ["retry", "pause", null] as const) {
        const rig = Rig.started(cube, { cases: names, settings: { besideInverse: true }, seed: 4 });
        const failed = rig.view.prompt!.name;
        mistake(rig);
        const next = rig.view.prompt!.name;
        if (before) rig.act(before);
        rig.act("retry-last");
        expect(rig.view.prompt!.name).toBe(failed);
        if (after === "retry") rig.act(after);
        if (after === "pause") { rig.act("pause"); rig.act("resume"); }
        else rig.turn(turns(failed));
        expect(rig.view.prompt, `${before}, ${after}`).toMatchObject({ name: next, hinted: before === "show-algorithm" });
        rig.act("skip");
        expect(rig.view.prompt!.name).not.toBe(next);
      }
    }
  });

  test("after an undoing and a pause, it is still the missed case that can be tried again", () => {
    for (const interrupt of [(rig: Rig) => rig.act("pause"), (rig: Rig) => (rig.connect("disconnected"), rig.connect(), rig.snapshot())]) {
      const rig = Rig.started(cube, { cases: names.slice(0, 12) });
      const missed = rig.view.prompt!.name;
      const wrong = turns(inverseCase(missed));
      rig.turn(wrong);
      rig.wait(1000);
      expect(rig.view.last!.record).toMatchObject({ case: missed, outcome: "incorrect" });
      const next = rig.view.prompt!.name;
      rig.turn(undo(wrong));
      rig.wait(1000);
      expect(rig.view).toMatchObject({ phase: "recall", undone: { maybeMistake: false } });
      interrupt(rig);
      // It is saved, for its `leadIn`, but it is not what the user did last.
      expect(rig.ended.at(-1)!.record).toMatchObject({ case: next, outcome: "invalid", moves: [] });
      expect(rig.view.last!.record).toMatchObject({ case: missed, outcome: "incorrect" });
      rig.act("resume");
      if (rig.view.prompt!.name === missed) continue;
      expect(rig.view.canRetryLast).toBe(true);
      rig.act("retry-last");
      expect(rig.view.prompt!.name).toBe(missed);
    }
  });

  test("a case failed again that way returns after the usual number of others", () => {
    const rig = Rig.started(cube, { cases: names, seed: 4 });
    const failed = rig.view.prompt!.name;
    mistake(rig);
    rig.act("retry-last");
    rig.turn(undo(turns(failed)));
    rig.wait(500);
    const asked: string[] = [];
    for (let i = 0; i < 5; i++) {
      asked.push(rig.view.prompt!.name);
      rig.turn(turns(asked[i]));
      rig.wait(200);
    }
    expect(asked.indexOf(failed)).toBe(4);
  });

  test("the one put off counts once towards the return of another missed case", () => {
    const rig = Rig.started(cube, { cases: names, seed: 4 });
    const right = () => { rig.turn(turns(rig.view.prompt!.name)); rig.wait(200); };
    const missed = rig.view.prompt!.name;
    rig.act("skip");
    right();
    rig.turn(undo(turns(rig.view.prompt!.name)));
    rig.wait(500);
    rig.act("retry-last");
    // The one tried again, the one put off and one more. With the one before, that is four others.
    for (let i = 0; i < 3; i++) {
      expect(rig.view.prompt!.name).not.toBe(missed);
      right();
    }
    expect(rig.view.prompt!.name).toBe(missed);
  });

  test("trying the last one again does not bring back a case that was done meanwhile", () => {
    const rig = Rig.started(cube, { cases: names, seed: 4 });
    const first = rig.view.prompt!.name;
    rig.act("skip");
    while (rig.view.prompt!.name !== first) {
      rig.turn(turns(rig.view.prompt!.name));
      rig.wait(200);
    }
    rig.answerMs = null;
    rig.turn(turns(first));
    const failed = rig.view.prompt!.name;
    rig.turn(undo(turns(failed)));
    rig.wait(500);
    const missed = () => rig.session.chooser.missed.map(({ name }) => name).sort();
    expect(missed()).toEqual([first, failed].sort());
    rig.snapshot();
    rig.act("retry-last");
    expect(rig.view.prompt!.name).toBe(failed);
    expect(missed()).toEqual([failed]);
  });

  test("trying the last one again after turning ends the one shown as skipped", () => {
    const rig = Rig.started(cube, { cases: names, seed: 4 });
    const failed = rig.view.prompt!.name;
    mistake(rig);
    rig.turn(["R", "U"]);
    rig.act("retry-last");
    expect(rig.ended[1].record).toMatchObject({ outcome: "skipped", done: "other", moves: ["R", "U"] });
    expect(rig.view.prompt!.name).toBe(failed);
    rig.turn(turns(failed));
    expect(rig.ended[2].record).toMatchObject({ outcome: "correct", case: failed });
    expect(rig.view.canRetryLast).toBe(false);
  });

  test("a right attempt that only waits for its pause is accepted first, whatever is tapped", () => {
    for (const action of ["skip", "retry", "show-algorithm", "pause", "stop"] as const) {
      const rig = Rig.started(cube, { cases: names });
      const { name } = rig.view.prompt!;
      rig.turn(FALSE_START);
      rig.wait(300);
      rig.turn(turns(name));
      rig.wait(300);
      rig.act(action);
      expect(rig.ended.map(({ record }) => [record.outcome, record.recovered, record.hinted]), action).toEqual([["correct", true, false]]);
      // At the first rest, and once for the end.
      expect(rig.requests, action).toBe(2);
      if (action === "pause" || action === "stop") expect(rig.view.phase).toBe(action === "pause" ? "paused" : "stopped");
      else expect(rig.view.prompt).toMatchObject({ number: 2, hinted: false });
      rig.wait(100);
      expect(rig.settled).toEqual(rig.ended);
    }
  });

  test("but not if everything together is another pair", () => {
    const rig = Rig.started(cube, { cases: [A, B], seed: 3 });
    const { name } = rig.view.prompt!;
    const other = name === A ? B : A;
    rig.turn([...turns(other), ...undo(turns(name))]);
    rig.wait(300);
    rig.turn(turns(name));
    rig.wait(100);
    rig.act("skip");
    expect(rig.ended[0].record).toMatchObject({ outcome: "skipped", done: other });
  });

  /** The last two turns are late, and the cube's state has overtaken them. */
  function withLateTurns() {
    const rig = Rig.started(cube, { cases: names, answerMs: null });
    const { name } = rig.view.prompt!;
    rig.turn(turns(name).slice(0, -2));
    const late = turns(name).slice(-2).map((move) => rig.makeMove(move));
    rig.snapshot();
    expect(rig.view.waitingFor).toBe("late-moves");
    return { rig, late, name };
  }

  test("while turns are late, an action waits for them", () => {
    for (const action of ["skip", "retry", "show-algorithm", "pause", "stop"] as const) {
      const { rig, late } = withLateTurns();
      rig.act(action);
      expect(rig.view).toMatchObject({ queued: action, phase: "execution", prompt: { number: 1, hinted: false } });
      expect(rig.ended).toEqual([]);
      rig.wait(300);
      late.forEach((event) => rig.feed(event));
      expect(rig.ended.map(({ record }) => [record.outcome, record.hinted]), action).toEqual([["correct", false]]);
      expect(rig.view.queued).toBeNull();
      if (action === "pause" || action === "stop") expect(rig.view).toMatchObject({ phase: action === "pause" ? "paused" : "stopped", prompt: null });
      else expect(rig.view.prompt).toMatchObject({ number: 2, hinted: false });
    }
  });

  test("and is done then if the attempt was not finished by them", () => {
    const { rig, late } = withLateTurns();
    rig.act("skip");
    // The second turn has still not come, so this is not yet the end of it.
    rig.feed(late[0]);
    expect(rig.view.queued).toBe("skip");
    rig.feed({ ...late[1], hostReceivedMs: rig.time });
    expect(outcomes(rig)).toEqual(["correct"]);

    const other = Rig.started(cube, { cases: names, answerMs: null });
    const event = other.makeMove("R");
    other.snapshot();
    other.act("skip");
    other.feed(event);
    expect(other.ended[0].record).toMatchObject({ outcome: "skipped", done: "other", moves: ["R"] });
  });

  test("if they never come, pause and stop still happen, and nothing takes the place of stop", () => {
    for (const [first, second, phase] of [["skip", "pause", "paused"], ["pause", "stop", "stopped"], ["stop", "skip", "stopped"]] as const) {
      for (const how of ["time", "disconnected"]) {
        const { rig } = withLateTurns();
        rig.act(first);
        rig.act(second);
        if (how === "time") rig.wait(2000);
        else rig.connect("disconnected");
        expect(rig.ended).toHaveLength(1);
        expect(rig.ended[0].record).toMatchObject({ outcome: "invalid", invalidReason: how === "time" ? "moves-missing" : "disconnected" });
        expect(rig.view, `${first}, ${second}`).toMatchObject({ phase, prompt: null, queued: null });
      }
    }
  });

  test("a waiting pause is never lost, and only resume cancels it", () => {
    for (const second of ["skip", "retry", "retry-last", "show-algorithm", "pause"] as const) {
      const { rig, late } = withLateTurns();
      rig.act("pause");
      rig.act(second);
      expect(rig.view.queued).toBe("pause");
      late.forEach((event) => rig.feed(event));
      expect(outcomes(rig)).toEqual(["correct"]);
      expect(rig.view, second).toMatchObject({ phase: "paused", queued: null });
    }
    const { rig, late, name } = withLateTurns();
    rig.act("pause");
    rig.act("resume");
    expect(rig.view).toMatchObject({ phase: "execution", queued: null, prompt: { number: 1, name } });
    late.forEach((event) => rig.feed(event));
    expect(rig.view).toMatchObject({ phase: "recall", prompt: { number: 2 } });
    // But not a waiting stop, or a waiting skip.
    for (const [first, phase] of [["stop", "stopped"], ["skip", "recall"]] as const) {
      const other = withLateTurns();
      other.rig.act(first);
      other.rig.act("resume");
      expect(other.rig.view.queued).toBe(first);
      other.late.forEach((event) => other.rig.feed(event));
      expect(other.rig.view.phase).toBe(phase);
    }
  });

  test("nothing is prompted while turns are late", () => {
    const { rig, late } = withLateTurns();
    const paused = only({ answerMs: null });
    paused.act("pause");
    const event = paused.makeMove("R");
    paused.snapshot();
    paused.act("resume");
    expect(paused.view).toMatchObject({ phase: "waiting", waitingFor: "late-moves", prompt: null });
    paused.feed(event);
    expect(paused.view.phase).toBe("recall");
    paused.turn(alg);
    expect(outcomes(paused)).toEqual(["correct"]);
    expect([rig.view.prompt!.number, late.length]).toEqual([1, 2]);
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

  test("pauses the session after a few in a row without a turn", () => {
    const rig = only({ settings: { timeLimitMs: 5000 } });
    rig.wait(10_000);
    rig.turn(["R"]);
    rig.wait(5000);
    expect(outcomes(rig)).toEqual(["timeout", "timeout", "timeout"]);
    rig.wait(14_000);
    expect(rig.view).toMatchObject({ phase: "recall", pausedIdle: false });
    rig.wait(3_600_000);
    expect(rig.ended).toHaveLength(6);
    expect(rig.view).toMatchObject({ phase: "paused", pausedIdle: true, prompt: null, unconfirmed: 0 });
    expect(nextCallAt(rig.session)).toBeNull();
    rig.act("resume");
    expect(rig.view).toMatchObject({ phase: "recall", pausedIdle: false });
    // An action also shows that somebody is there.
    rig.wait(14_000);
    rig.act("show-algorithm");
    rig.wait(5000);
    expect(rig.view.phase).toBe("recall");
    rig.act("pause");
    expect(rig.view).toMatchObject({ phase: "paused", pausedIdle: false });
  });

  test("gives no execution time, whatever was done", () => {
    const rig = only({ settings: { timeLimitMs: 2000 } });
    rig.turn(turns(B), 40);
    rig.wait(2000 - turns(B).length * 40);
    expect(rig.ended[0].record).toMatchObject({ outcome: "timeout", done: B, executionMs: null });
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

  test("a missed case whose return is cut short or taken back comes again", () => {
    const cut: Record<string, (rig: Rig) => void> = {
      pause: (rig) => { rig.act("pause"); rig.act("resume"); },
      disconnected: (rig) => { rig.connect("disconnected"); rig.connect(); rig.snapshot(); },
      "taken back": (rig) => {
        rig.answerMs = null;
        rig.turn(turns(rig.view.prompt!.name));
        rig.connect("disconnected");
        expect(rig.settled.at(-2)!.record.invalidReason).toBe("unconfirmed");
        rig.answerMs = 40;
        rig.connect();
        rig.snapshot();
      },
    };
    for (const [how, run] of Object.entries(cut)) {
      const rig = Rig.started(cube, { cases: names });
      const { name } = rig.view.prompt!;
      rig.act("skip");
      expect(chosenAfter(rig, 4), how).not.toContain(name);
      expect(rig.view.prompt!.name, how).toBe(name);
      run(rig);
      expect(chosenAfter(rig, 6), how).toContain(name);
      // Now it was done and confirmed.
      expect(rig.session.chooser.missed, how).toEqual([]);
    }
  });

  test("a case missed again before the first answer is confirmed stays on the list", () => {
    const rig = only({ answerMs: null });
    rig.turn(alg);
    rig.act("skip");
    rig.snapshot();
    expect(rig.settled.map(({ record }) => record.outcome)).toEqual(["correct", "skipped"]);
    expect(rig.session.chooser.missed.map(({ name }) => name)).toEqual([A]);
    rig.turn(alg);
    rig.snapshot();
    expect(rig.session.chooser.missed).toEqual([]);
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
