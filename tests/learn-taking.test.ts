// Every cube, algorithm and time here is made up.
import { describe, expect, test } from "vitest";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState, toFacelets } from "../src/cube/state";
import { afterPause, startTracking, track } from "../src/device/tracker";
import { DEFAULT_TAKING, FAILURES, createTaking, nextCallAt, step, viewOf } from "../src/learn/taking";
import { NO_FAULTS, Rig, TURNS, WHITE_GREEN, attempts, madeUpAlgs, turnFacelets, turnsOf } from "./learn-helpers";

const cube = await loadCube();
const ALG = turnsOf("[R U R', D]");
const { answerMs, waitMs, lateTurnsMs, lateAskMs, restMs, forgetMs } = DEFAULT_TAKING;
const START = { type: "start", nowMs: 0, hold: WHITE_GREEN, openRequests: null } as const;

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
    step(taking, { ...START, nowMs: 5 });
    expect(JSON.stringify(taking)).toBe(before);
    expect(step(taking, { ...START, nowMs: 5 })).toEqual(step(taking, { ...START, nowMs: 5 }));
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
    expect(rig.view).toEqual({ phase: "off", failure: null, turns: [], tooSoon: false, take: null, turnedSince: false });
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
    rig.input({ type: "request-sent", nowMs: rig.time });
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
    rig.input({ type: "request-sent", nowMs: rig.time });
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
    rig.input({ type: "request-sent", nowMs: rig.time });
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
    rig.input({ type: "request-sent", nowMs: rig.time });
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

  test("nor is one from further back", () => {
    const rig = started();
    rig.answers = false;
    rig.report(rig.turnSilently("R"));
    const first = rig.snapshot();
    rig.report(first);
    rig.report(rig.turnSilently("U"));
    rig.report(rig.snapshot());
    rig.act("done");
    rig.report(first);
    expect(rig.taking.wait).toMatchObject({ heard: true, answers: 0 });
  });

  test("a request is forgotten in the end, so it does not slow down every later one", () => {
    const rig = started();
    rig.input({ type: "request-sent", nowMs: rig.time });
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
    rig.turnAll(["R"]);
    rig.answers = false;
    rig.act("done");
    rig.report(rig.turnSilently("U"));
    // Sent after that turn, but he is still turning.
    const during = rig.snapshot();
    rig.turnSilently("F");
    rig.report(during);
    expect(rig.view).toMatchObject({ phase: "finishing", turns: ["R", "U"] });
  });

  test("a state that software worked out is no answer", () => {
    const rig = started();
    rig.answers = false;
    rig.report(rig.turnSilently("R"));
    rig.input({ type: "request-sent", nowMs: rig.time });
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
  test.each(["starting", "finishing"] as const)("a cube that does not answer is asked a few times, and then given up: %s", (phase) => {
    const rig = phase === "starting" ? new Rig(cube) : started();
    if (phase === "finishing") rig.turnAll(ALG);
    const { asked } = rig;
    rig.answers = false;
    rig.act(phase === "starting" ? "start" : "done");
    rig.wait(waitMs - 1);
    expect(rig.phase).toBe(phase);
    // Less and less often, because a slow cube gets slower if it is asked more.
    expect(rig.asked - asked).toBe(6);
    rig.wait(1);
    expect(failure(rig)).toBe("no-answer");
    expect(nextCallAt(rig.taking)).toBeNull();
  });

  test("answers that are not enough do not make the wait longer, and the reason is another", () => {
    const rig = started();
    rig.turnAll(ALG);
    for (let i = 0; i < 40; i++) rig.input({ type: "request-sent", nowMs: rig.time });
    rig.answers = false;
    rig.act("done");
    for (let i = 0; i < 19; i++) {
      rig.wait(500);
      rig.report(rig.snapshot());
    }
    expect(rig.phase).toBe("finishing");
    rig.wait(500);
    expect(failure(rig)).toBe("too-slow");
  });

  test("nor do turns that never stop after done", () => {
    const rig = started();
    rig.turnAll(["R"]);
    rig.act("done");
    for (let i = 0; i < 99; i++) {
      rig.report(rig.turnSilently("U"));
      rig.wait(100);
    }
    expect(rig.phase).toBe("finishing");
    rig.wait(100);
    expect(rig.phase).toBe("failed");
  });

  test("an answer of a kind heard before counts as a sign of life", () => {
    const rig = new Rig(cube);
    const old = rig.snapshot();
    rig.answers = false;
    rig.act("start");
    rig.report(old);
    rig.wait(waitMs);
    expect(failure(rig)).toBe("too-slow");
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
    rig.input({ type: "tick", nowMs: rig.time + answerMs * 5 });
    expect(rig.asked).toBe(2);
    expect(rig.phase).toBe("starting");
  });
});

describe("requests are counted when they are sent", () => {
  test("one that waits behind another is not expected to be answered twice", () => {
    const rig = started({ oneAtATime: true });
    rig.turnAll(ALG);
    rig.ask();
    rig.act("done");
    rig.input({ type: "tick", nowMs: rig.time });
    expect(rig.taking.requests.filter(({ open }) => open)).toHaveLength(1);
    // Two answers, about 40 ms each.
    rig.wait(150);
    expect(taken(rig)).toEqual(ALG);
  });

  test("a lost one holds up the next, but only once", () => {
    const rig = started({ oneAtATime: true });
    rig.turnAll(ALG);
    rig.answers = false;
    rig.ask();
    rig.answers = true;
    rig.act("done");
    rig.wait(3000 + 300);
    expect(taken(rig)).toEqual(ALG);
  });

  test("hearing that one is sent never asks for another", () => {
    const rig = new Rig(cube);
    rig.act("start");
    const { taking, outputs } = step(rig.taking, { type: "request-sent", nowMs: rig.time + waitMs * 2 });
    expect(outputs).toEqual([]);
    expect(taking.phase).toBe("starting");
  });

  test("without a word that it was sent, no answer is good enough", () => {
    const rig = started();
    rig.turnAll(["R"]);
    let taking = step(rig.taking, { type: "done", nowMs: rig.time }).taking;
    for (let i = 0; i < 9; i++) {
      const event = rig.snapshot();
      taking = step(taking, { type: "cube", nowMs: rig.time, event, tracking: (rig.tracking = track(rig.tracking, event)) }).taking;
    }
    expect(taking.phase).toBe("finishing");
  });

  test("those from before this attempt can be given at the start", () => {
    const rig = new Rig(cube);
    rig.turnAll(["R"]);
    rig.answers = false;
    rig.input({ ...START, nowMs: rig.time, openRequests: 1 });
    rig.report(rig.snapshot());
    expect(rig.phase).toBe("starting");
    rig.report(rig.snapshot());
    expect(rig.phase).toBe("doing");
  });

  test("and are not mistaken for all there were", () => {
    const rig = new Rig(cube);
    rig.turnAll(["R"]);
    rig.answers = false;
    rig.sendRequest();
    rig.input({ ...START, nowMs: rig.time, openRequests: 0 });
    rig.report(rig.snapshot());
    expect(rig.phase).toBe("starting");
    rig.answers = true;
    rig.wait(answerMs * 2 + 100);
    expect(rig.phase).toBe("doing");
  });
});

describe("states that nobody asked for", () => {
  test.each(["sent by themselves", "sent twice for one request"])("%s: from then on one more answer is needed", (how) => {
    const rig = started();
    rig.wait(300);
    rig.answers = false;
    rig.report(rig.turnSilently("R"));
    if (how === "sent twice for one request") rig.sendRequest();
    for (let i = 0; i < 3; i++) rig.report(rig.snapshot());
    rig.report(rig.turnSilently("F"));
    const late = rig.snapshot();
    rig.turnSilently("U");
    rig.act("done");
    rig.report(late);
    // Taken now, it would lack the U.
    expect(rig.view).toMatchObject({ phase: "finishing", turns: ["R", "F"] });
    rig.answers = true;
    rig.wait(answerMs * 2 + lateTurnsMs + 100);
    expect(failure(rig)).toBe("turns-missing");
  });

  test("a request that a repeat seemed to answer may still be answered", () => {
    const rig = new Rig(cube);
    const old = rig.snapshot();
    rig.answers = false;
    rig.act("start");
    rig.report(old);
    rig.report(rig.snapshot());
    expect(rig.phase).toBe("doing");
    rig.report(rig.turnSilently("R"));
    // The answer to the first request.
    const late = rig.snapshot();
    rig.turnSilently("U");
    rig.act("done");
    rig.report(late);
    expect(rig.view).toMatchObject({ phase: "finishing", turns: ["R"] });
  });
});

describe("a last turn that got lost", () => {
  test("is asked after again and again, so that the driver can fetch it", () => {
    const rig = started();
    rig.turnAll(["R", "U"]);
    const lost = rig.turnSilently("F");
    rig.done();
    const { asked } = rig;
    rig.wait(lateAskMs - 100);
    expect(rig.asked).toBe(asked + 1);
    rig.wait(lateAskMs);
    expect(rig.asked).toBe(asked + 2);
    rig.report(lost);
    expect(taken(rig)).toEqual(["R", "U", "F"]);
  });

  test("the turns before it stay in view", () => {
    const rig = started();
    rig.turnAll(["R", "U"]);
    rig.turnSilently("F");
    rig.report(rig.turnSilently("D"));
    expect(rig.view.turns).toEqual(["R", "U"]);

    const last = started();
    last.turnAll(["R", "U"]);
    last.turnSilently("F");
    last.done();
    expect(last.view).toMatchObject({ phase: "finishing", turns: ["R", "U"] });
  });
});

describe("a sleep of the page", () => {
  const sleep = (rig: Rig) => {
    rig.tracking = afterPause(rig.tracking);
    rig.input({ type: "slept", nowMs: rig.time, tracking: rig.tracking });
  };

  test("ends the attempt at once, and says so", () => {
    const starting = new Rig(cube);
    starting.act("start");
    const doing = started();
    doing.turnAll(["R"]);
    const finishing = started();
    finishing.turnAll(["R"]);
    finishing.act("done");
    for (const rig of [starting, doing, finishing]) {
      sleep(rig);
      expect(rig.view.failure).toEqual({ reason: "asleep", message: FAILURES.asleep });
    }
  });

  test("is not blamed on him if he starts right after it", () => {
    const rig = new Rig(cube);
    sleep(rig);
    expect(rig.phase).toBe("off");
    rig.act("start");
    expect(failure(rig)).toBe("not-synced");

    const untold = new Rig(cube);
    untold.tracking = afterPause(untold.tracking);
    untold.start();
    expect(failure(untold)).toBe("lost-track");
  });

  test("keeps a take, but the cube may have turned since", () => {
    const rig = started();
    rig.turnAll(["R"]);
    rig.done();
    sleep(rig);
    expect(rig.view).toMatchObject({ phase: "taken", turns: ["R"], turnedSince: true });
  });
});

describe("what the screens cannot get wrong", () => {
  test("the take has the hold from when he started", () => {
    const hold = { top: "D", front: "F" } as { top: "D" | "U"; front: "F" };
    const rig = new Rig(cube);
    rig.start(hold);
    hold.top = "U";
    rig.turnAll(["R"]);
    rig.done();
    expect(rig.view.take!.hold).toEqual({ top: "D", front: "F" });
  });

  test("done before any turn goes on, and says so", () => {
    const rig = started();
    rig.done();
    expect(rig.view).toMatchObject({ phase: "doing", tooSoon: true, take: null });
    expect(nextCallAt(rig.taking)).toBeNull();
    rig.turnAll(ALG);
    expect(rig.view.tooSoon).toBe(false);
    rig.done();
    expect(taken(rig)).toEqual(ALG);
  });

  test("also if he starts turning before the answer comes", () => {
    const rig = started();
    rig.answers = false;
    rig.act("done");
    rig.turnAll(ALG);
    expect(rig.phase).toBe("doing");
    rig.answers = true;
    rig.wait(waitMs);
    rig.done();
    expect(taken(rig)).toEqual(ALG);
  });

  test.each(["start", "again"] as const)("%s throws a take away only on purpose", (type) => {
    const rig = started();
    rig.turnAll(ALG);
    rig.done();
    const { asked, view } = rig;
    rig.input({ ...START, type, nowMs: rig.time });
    expect(rig.view).toEqual(view);
    expect(rig.asked).toBe(asked);
    rig.input({ ...START, type, nowMs: rig.time, discard: true });
    expect(rig.view).toMatchObject({ phase: "starting", take: null });
  });
});

describe("a break", () => {
  test("a cube that was never connected, or is still connecting, is not connected", () => {
    const start = (options: Parameters<typeof createTaking>[0]) => step(createTaking(options), START).taking.failure;
    expect(start({ tracking: null })).toBe("disconnected");
    expect(start({ tracking: startTracking(cube) })).toBe("disconnected");
    expect(start({ tracking: startTracking(cube), connected: true })).toBe("not-synced");
    const rig = new Rig(cube);
    expect(start({ tracking: rig.tracking })).toBeNull();
    rig.connection("connecting");
    rig.act("start");
    expect(failure(rig)).toBe("disconnected");
  });

  test("an event without a number ends it", () => {
    const rig = started();
    rig.report({ ...rig.snapshot(), deviceSerial: null });
    expect(failure(rig)).toBe("no-serials");
  });

  test("more turns than the tracker keeps end it", () => {
    const rig = started();
    for (let i = 0; i < 2100; i++) rig.tracking = track(rig.tracking, rig.turnSilently("R"));
    rig.report(rig.turnSilently("R"));
    expect(failure(rig)).toBe("too-long");
  });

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
    for (let i = 0; i < 3; i++) rig.input({ type: "request-sent", nowMs: rig.time });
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
    expect(failure(rig)).toBe("lost-track");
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
    ["one request at a time", { lose: 0.01, late: 0.1, repeat: 0.05, lateMs: 400 }, 0.05, 400, 0.4, true],
    ["one request at a time, much late", { lose: 0.02, late: 0.3, repeat: 0.2, lateMs: 3000 }, 0.1, 400, 0.02, true],
    ["no faults", NO_FAULTS, 0, 100, 1],
    ["late and careless", { lose: 0, late: 0.3, repeat: 0.2, lateMs: 2500 }, 0.1, 400, 0.1],
    ["everything wrong", { lose: 0.02, late: 0.3, repeat: 0.2, lateMs: 3000 }, 0.1, 400, 0.03],
  ])("%s", (_name, faults, careless, cubes, leastTaken, oneAtATime = false) => {
    let [count, takes] = [0, 0];
    for (let seed = 1; seed <= cubes; seed++) {
      for (const { phase, wrong, take } of attempts(cube, algs, seed, faults, careless, oneAtATime)) {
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
