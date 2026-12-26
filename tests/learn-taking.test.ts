// Every cube, algorithm and time here is made up.
import { describe, expect, test } from "vitest";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState, toFacelets } from "../src/cube/state";
import { afterPause } from "../src/device/tracker";
import { DEFAULT_TAKING, FAILURES, createTaking, nextCallAt, step, viewOf } from "../src/learn/taking";
import { NO_FAULTS, Rig, TURNS, WHITE_GREEN, attempts, madeUpAlgs, turnFacelets, turnsOf } from "./learn-helpers";

const cube = await loadCube();
const ALG = turnsOf("[R U R', D]");
const { answerMs, tries, lateTurnsMs, restMs, forgetMs } = DEFAULT_TAKING;

function started(options: ConstructorParameters<typeof Rig>[1] = {}): Rig {
  const rig = new Rig(cube, options);
  rig.start();
  expect(rig.phase).toBe("doing");
  return rig;
}
const taken = (rig: Rig) => rig.view.take?.moves.map(({ move }) => move);
const failure = (rig: Rig) => rig.view.failure?.reason;

test("the cube made of stickers agrees with the app's own", () => {
  const moves = Array.from({ length: 200 }, (_, i) => TURNS[(i * i + 3 * i) % 12]);
  expect(moves.reduce(turnFacelets, SOLVED_FACELETS)).toBe(toFacelets(applyMoves(solvedState(cube), moves)));
});

describe("one algorithm", () => {
  test("is taken down exactly, with its states", () => {
    const rig = new Rig(cube);
    rig.turnAll(["F", "R'"]);
    const start = rig.facelets;
    rig.start();
    rig.turnAll(ALG);
    expect(rig.view).toMatchObject({ phase: "doing", turns: ALG, take: null });
    rig.done();
    expect(rig.view).toMatchObject({ phase: "taken", failure: null, turns: ALG, turnedSince: false });
    expect(taken(rig)).toEqual(ALG);
    expect(toFacelets(rig.view.take!.start)).toBe(start);
    expect(toFacelets(rig.view.take!.end)).toBe(rig.facelets);
    expect(nextCallAt(rig.taking)).toBeNull();
  });

  test("turns that cancel out are kept", () => {
    const rig = started();
    rig.turnAll(["R", "R'", "U"]);
    rig.done();
    expect(taken(rig)).toEqual(["R", "R'", "U"]);
  });

  test("again and again, each from where the last one ended", () => {
    const rig = started();
    rig.turnAll(["R"]);
    rig.done();
    rig.turnAll(["F"]);
    expect(rig.view.turnedSince).toBe(true);
    rig.act("again");
    rig.wait(200);
    expect(rig.view).toMatchObject({ phase: "doing", turns: [], turnedSince: false });
    rig.turnAll(["U"]);
    rig.done();
    expect(taken(rig)).toEqual(["U"]);
  });

  test("the same inputs give the same result, and old values never change", () => {
    const before = JSON.stringify(createTaking({ tracking: null }));
    const taking = createTaking({ tracking: null });
    step(taking, { type: "start", nowMs: 5 });
    expect(JSON.stringify(taking)).toBe(before);
    expect(step(taking, { type: "start", nowMs: 5 })).toEqual(step(taking, { type: "start", nowMs: 5 }));
  });
});

describe("the buttons", () => {
  test("do nothing where they make no sense", () => {
    const rig = new Rig(cube);
    for (const action of ["done", "again", "cancel"] as const) {
      rig.act(action);
      expect(rig.phase).toBe("off");
    }
    rig.act("start");
    rig.act("done");
    expect(rig.phase).toBe("starting");
    rig.wait(200);
    rig.turnAll(["R"]);
    rig.act("start");
    expect(rig.view).toMatchObject({ phase: "doing", turns: ["R"] });
    expect(rig.asked).toBeLessThanOrEqual(2);
  });

  test("cancel forgets everything, and again starts over", () => {
    const rig = started();
    rig.turnAll(["R"]);
    rig.act("cancel");
    expect(rig.view).toEqual({ phase: "off", failure: null, turns: [], take: null, turnedSince: false });
    expect(nextCallAt(rig.taking)).toBeNull();
    rig.start();
    rig.turnAll(["U"]);
    rig.act("again");
    expect(rig.phase).toBe("starting");
    rig.wait(200);
    rig.turnAll(["F"]);
    rig.done();
    expect(taken(rig)).toEqual(["F"]);
  });
});

describe("starting", () => {
  test("begins only from an answer", () => {
    const rig = new Rig(cube);
    rig.act("start");
    expect(rig.phase).toBe("starting");
    expect(rig.asked).toBe(1);
    rig.wait(10);
    expect(rig.phase).toBe("starting");
    rig.wait(200);
    expect(rig.phase).toBe("doing");
  });

  test("a cube that does not number its turns is refused at once", () => {
    const rig = new Rig(cube, { numbered: false });
    rig.act("start");
    expect(rig.view).toMatchObject({ phase: "failed", failure: { reason: "no-serials", message: FAILURES["no-serials"] } });
    expect(rig.asked).toBe(0);
  });

  test("without a known state it does not start, but asks for it", () => {
    const rig = new Rig(cube, { numbered: false });
    rig.connection("connected");
    rig.act("start");
    expect(failure(rig)).toBe("not-synced");
    expect(rig.asked).toBe(1);
    rig.wait(200);
    rig.act("start");
    expect(failure(rig)).toBe("no-serials");
    expect(step(createTaking({ tracking: null }), { type: "start", nowMs: 0 }).taking.failure).toBe("not-synced");
  });

  test("a turn before the word to go would be left out, so he starts again", () => {
    const rig = new Rig(cube);
    rig.act("start");
    rig.turn("R");
    rig.wait(300);
    expect(failure(rig)).toBe("turned-early");
  });

  test("also if only the cube's state shows it", () => {
    const rig = new Rig(cube);
    rig.turnSilently("R");
    rig.start();
    expect(failure(rig)).toBe("turned-early");
  });

  test("an older turn that is repeated does no harm", () => {
    const rig = new Rig(cube);
    const event = rig.turnSilently("R");
    rig.report(event);
    rig.start();
    rig.report(event);
    rig.turnAll(["U"]);
    rig.done();
    expect(taken(rig)).toEqual(["U"]);
  });

  test("an answer to an older request is not used", () => {
    const rig = new Rig(cube);
    // Asked for by another part of the page, and answered before a turn that is still on its way.
    rig.input({ type: "other-request", nowMs: rig.time });
    rig.report(rig.turnSilently("U"));
    const old = rig.snapshot();
    const setup = rig.turnSilently("F");
    rig.act("start");
    rig.report(old);
    expect(rig.phase).toBe("starting");
    rig.report(setup);
    rig.wait(300);
    expect(failure(rig)).toBe("turned-early");
  });

  test("answers in the wrong order leave it in doubt, so it asks again", () => {
    const rig = new Rig(cube);
    rig.report(rig.turnSilently("U"));
    rig.input({ type: "other-request", nowMs: rig.time });
    const old = rig.snapshot();
    rig.report(rig.turnSilently("F"));
    rig.answers = false;
    rig.act("start");
    rig.report(rig.snapshot());
    rig.report(old);
    expect(rig.phase).toBe("starting");
    expect(rig.asked).toBe(2);
    rig.report(rig.snapshot());
    expect(rig.phase).toBe("doing");
  });

  test("nor is one from before this was created", () => {
    const rig = new Rig(cube);
    rig.taking = createTaking({ tracking: rig.tracking, openRequests: 1, nowMs: rig.time });
    rig.answers = false;
    rig.act("start");
    rig.report(rig.snapshot());
    expect(rig.phase).toBe("starting");
    rig.report(rig.snapshot());
    // The second may be the first one repeated, and the third cannot be.
    rig.report(rig.snapshot());
    expect(rig.phase).toBe("doing");
  });

  test("nor is a repeat of one from before the button", () => {
    const rig = new Rig(cube);
    const old = rig.snapshot();
    rig.report(old);
    rig.answers = false;
    rig.act("start");
    rig.report(old);
    expect(rig.phase).toBe("starting");
    expect(rig.asked).toBe(2);
    rig.report(rig.snapshot());
    expect(rig.phase).toBe("doing");
  });
});

describe("finishing", () => {
  test("a turn that was never reported is found, and the algorithm is refused", () => {
    for (const lost of [0, 3, ALG.length - 1]) {
      const rig = started();
      ALG.forEach((move, i) => (i === lost ? rig.turnSilently(move) : rig.report(rig.turnSilently(move))));
      rig.done();
      rig.wait(lateTurnsMs);
      expect(failure(rig)).toBe("turns-missing");
      expect(rig.view.take).toBeNull();
    }
  });

  test("late turns are waited for, but not for ever", () => {
    const rig = started();
    rig.turnAll(["R", "U"]);
    const late = rig.turnSilently("F");
    rig.done();
    expect(rig.phase).toBe("finishing");
    rig.wait(lateTurnsMs - 300);
    expect(rig.phase).toBe("finishing");
    rig.report(late);
    expect(taken(rig)).toEqual(["R", "U", "F"]);

    const never = started();
    const first = never.turnSilently("R");
    never.report(first);
    never.turnSilently("F");
    never.act("done");
    for (let i = 0; i < 4; i++) {
      never.wait(lateTurnsMs / 4 + 25);
      // Hearing an old turn again does not give the late one more time.
      if (never.phase === "finishing") never.report(first);
    }
    expect(failure(never)).toBe("turns-missing");
  });

  test("late turns come in the order they were done", () => {
    const rig = started();
    const [r, u, f] = (["R", "U", "F"] as const).map((move) => rig.turnSilently(move));
    [f, u, r, u].forEach((event) => rig.report(event));
    rig.done();
    expect(taken(rig)).toEqual(["R", "U", "F"]);
  });

  test("an answer from before the last turns is not used", () => {
    const rig = started();
    rig.answers = false;
    rig.report(rig.turnSilently("R"));
    rig.input({ type: "other-request", nowMs: rig.time });
    const old = rig.snapshot();
    rig.turnSilently("U");
    rig.act("done");
    rig.report(old);
    // As far as anyone can tell, that was the whole algorithm.
    expect(rig.view).toMatchObject({ phase: "finishing", turns: ["R"] });
    // Two, because a request from the start may also be open.
    for (let i = 0; i < 2; i++) rig.report(rig.snapshot());
    rig.wait(lateTurnsMs + 1);
    expect(failure(rig)).toBe("turns-missing");
  });

  test("answers in the wrong order leave the end in doubt too", () => {
    const rig = started();
    rig.wait(forgetMs + 1);
    rig.answers = false;
    rig.report(rig.turnSilently("R"));
    rig.input({ type: "other-request", nowMs: rig.time });
    const old = rig.snapshot();
    rig.report(rig.turnSilently("U"));
    rig.act("done");
    rig.report(rig.snapshot());
    rig.report(old);
    expect(rig.phase).toBe("finishing");
    rig.report(rig.snapshot());
    expect(taken(rig)).toEqual(["R", "U"]);
  });

  test("nor is a repeat of one from during the algorithm", () => {
    const rig = started();
    rig.answers = false;
    rig.report(rig.turnSilently("R"));
    const during = rig.snapshot();
    rig.report(during);
    rig.turnSilently("U");
    rig.act("done");
    rig.report(during);
    expect(rig.phase).toBe("finishing");
  });

  test("a request is forgotten in the end, so it does not slow down every later one", () => {
    const rig = started();
    rig.input({ type: "other-request", nowMs: rig.time });
    rig.wait(forgetMs + 1);
    rig.turnAll(["R"]);
    const { asked } = rig;
    rig.done();
    expect(rig.phase).toBe("taken");
    expect(rig.asked).toBe(asked + 1);
  });

  test("if he turns again, it asks again once he is still, and those turns count", () => {
    const rig = started();
    rig.turnAll(["R"]);
    const { asked } = rig;
    rig.act("done");
    rig.report(rig.turnSilently("U"));
    rig.report(rig.turnSilently("F"));
    expect(nextCallAt(rig.taking)).toBe(rig.time + restMs);
    rig.wait(restMs - 1);
    expect(rig.phase).toBe("finishing");
    expect(rig.asked).toBe(asked + 1);
    rig.wait(200);
    expect(taken(rig)).toEqual(["R", "U", "F"]);
  });

  test("the answer that came before that turn is not used", () => {
    const rig = started();
    rig.answers = false;
    rig.act("done");
    rig.report(rig.turnSilently("U"));
    // Sent after that turn, but he is still turning.
    const during = rig.snapshot();
    rig.turnSilently("F");
    rig.report(during);
    expect(rig.view).toMatchObject({ phase: "finishing", turns: ["U"] });
  });

  test("a state that software worked out is no answer", () => {
    const rig = started();
    rig.answers = false;
    rig.report(rig.turnSilently("R"));
    rig.input({ type: "other-request", nowMs: rig.time });
    const old = rig.snapshot();
    rig.turnSilently("U");
    rig.act("done");
    for (const source of ["accumulated", "unknown", "accumulated"] as const) rig.report({ ...old, source });
    // If those had counted, this one would be taken as new enough.
    rig.report(old);
    expect(rig.view).toMatchObject({ phase: "finishing", turns: ["R"] });
  });
});

describe("it never waits for ever", () => {
  test("a cube that does not answer is asked a few times", () => {
    const rig = new Rig(cube);
    rig.answers = false;
    rig.act("start");
    rig.wait(tries * answerMs - 1);
    expect(rig.phase).toBe("starting");
    expect(rig.asked).toBe(tries);
    rig.wait(1);
    expect(failure(rig)).toBe("no-answer");
    expect(nextCallAt(rig.taking)).toBeNull();
  });

  test("also at the end", () => {
    const rig = started();
    rig.turnAll(ALG);
    rig.answers = false;
    rig.act("done");
    rig.wait(tries * answerMs);
    expect(failure(rig)).toBe("no-answer");
  });

  test("one lost answer costs only a second request", () => {
    const rig = started();
    rig.turnAll(ALG);
    rig.answers = false;
    rig.act("done");
    rig.answers = true;
    rig.wait(answerMs + 3 * answerMs);
    expect(taken(rig)).toEqual(ALG);
  });

  test("a cube whose answers settle nothing is given up", () => {
    const rig = started();
    rig.answers = false;
    rig.act("done");
    for (let i = 0; i < 20 && rig.phase === "finishing"; i++) {
      rig.report({ ...rig.snapshot(), facelets: "nonsense" });
      rig.wait(1);
    }
    expect(failure(rig)).toBe("unsettled");
  });

  test("a late tick is fine", () => {
    const rig = new Rig(cube);
    rig.answers = false;
    rig.act("start");
    rig.input({ type: "tick", nowMs: rig.time + 60_000 });
    expect(rig.asked).toBe(2);
    expect(rig.phase).toBe("starting");
  });
});

describe("a break", () => {
  test.each(["disconnected", "connecting"] as const)("%s ends it at once", (status) => {
    const rig = started();
    rig.turnAll(["R"]);
    rig.connection(status);
    expect(failure(rig)).toBe("disconnected");
  });

  test("a cube that is not connected is not asked", () => {
    const rig = new Rig(cube);
    rig.connection("disconnected");
    const { asked } = rig;
    rig.act("start");
    expect(failure(rig)).toBe("disconnected");
    expect(rig.asked).toBe(asked);
  });

  test("requests from an old connection are not waited for", () => {
    const rig = new Rig(cube);
    for (let i = 0; i < 3; i++) rig.input({ type: "other-request", nowMs: rig.time });
    rig.connection("disconnected");
    rig.connection("connected");
    rig.report(rig.snapshot());
    rig.answers = false;
    rig.act("start");
    // The first may be a repeat of the one before.
    for (let i = 0; i < 2; i++) rig.report(rig.snapshot());
    expect(rig.phase).toBe("doing");
  });

  test("a pause of the page is one too", () => {
    const rig = started();
    rig.turnAll(["R"]);
    rig.tracking = afterPause(rig.tracking);
    rig.turnAll(["U"]);
    rig.done();
    expect(failure(rig)).toBe("turns-missing");
  });

  test("a cube in another state than its turns lead to", () => {
    const rig = started();
    rig.turnAll(["R"]);
    rig.facelets = turnFacelets(rig.facelets, "U");
    rig.done();
    expect(rig.phase).toBe("failed");
    expect(rig.view.take).toBeNull();
  });

  test("after one, the next go works", () => {
    const rig = started();
    rig.connection("disconnected");
    rig.connection("connected");
    rig.report(rig.snapshot());
    rig.act("again");
    rig.wait(200);
    rig.turnAll(ALG);
    rig.done();
    expect(taken(rig)).toEqual(ALG);
  });

  test("every reason has words for the screen", () => {
    for (const message of Object.values(FAILURES)) expect(message).toMatch(/^[A-Z].*\.$/);
    expect(viewOf(createTaking({ tracking: null })).failure).toBeNull();
  });
});

describe("at random", () => {
  // Every offered algorithm is compared with the turns of a cube made of stickers.
  const algs = [...madeUpAlgs(cube, "UFR").values()].slice(0, 60).map(({ alg }): QuarterTurn[] => turnsOf(alg, WHITE_GREEN));

  test.each([
    ["no faults", NO_FAULTS, 0, 100, 1],
    ["late and careless", { lose: 0, late: 0.3, repeat: 0.2, lateMs: 2500 }, 0.1, 400, 0.1],
    ["everything wrong", { lose: 0.02, late: 0.3, repeat: 0.2, lateMs: 3000 }, 0.1, 400, 0.03],
  ])("%s", (_name, faults, careless, cubes, leastTaken) => {
    let [count, takes] = [0, 0];
    for (let seed = 1; seed <= cubes; seed++) {
      for (const { phase, wrong, take } of attempts(cube, algs, seed, faults, careless)) {
        expect(wrong, `seed ${seed}`).toBeNull();
        expect(phase, `seed ${seed}`).not.toBe("stuck");
        count += 1;
        if (take) takes += 1;
      }
    }
    expect(count).toBe(cubes * 4);
    expect(takes / count).toBeGreaterThanOrEqual(leastTaken);
  }, 30_000);
});
