// The practice page without its screens: the real trainer, Lab controller and database, and a made-up cube.
import { IDBObjectStore } from "fake-indexeddb";
import { afterEach, describe, expect, test, vi } from "vitest";
import { algorithmText } from "../src/app/practice/drill";
import { Saver } from "../src/app/practice/saver";
import { PATIENCE_MS, UNDONE_MS } from "../src/app/practice/times";
import { deleteAlgorithm, listAlgorithms } from "../src/storage/algorithms";
import { readSettings } from "../src/storage/settings";
import { inverseCase } from "../src/training/cases";
import { cube } from "./lab-kit";
import { ALGS, drilling, practiceKit, settle, WHITE_ORANGE, type Kit } from "./practice-kit";
import { turnsOf, undo } from "./training-helpers";
import { addAlgorithm } from "../src/storage/algorithms";

afterEach(() => void vi.restoreAllMocks());
const CORNERS = [...ALGS.keys()].filter((name) => name.startsWith("UFR>"));
const EDGES = [...ALGS.keys()].filter((name) => name.startsWith("UF>"));
const outcomes = async (kit: Kit) => (await kit.saved()).attempts.map((a) => a.invalidReason ?? a.outcome);

describe("setting up", () => {
  test("offers only pairs with an algorithm, 15 at a time, and remembers the choice", async () => {
    const kit = await practiceKit({ cases: [...CORNERS.slice(0, 40), ...EDGES.slice(0, 5)], connect: false });
    const { actions } = kit.practice;
    expect(kit.view.setup).toMatchObject({ matching: 40, without: 378 - 40, fresh: 15, missed: 0, timed: 0, hold: WHITE_ORANGE, holdChosen: true });
    expect(kit.view.setup.chosen).toHaveLength(15);
    actions.setSize(null);
    expect(kit.view.setup.chosen).toHaveLength(40);
    actions.setWhich("letters");
    expect(kit.view.setup.chosen).toHaveLength(0);
    const { sticker } = kit.view.setup.firsts[0];
    actions.toggleLetter(sticker);
    expect(kit.view.setup.chosen.length).toBeGreaterThan(0);
    expect(kit.view.setup.chosen.every((each) => each.first === sticker)).toBe(true);
    actions.setKind("edge");
    expect(kit.view.setup).toMatchObject({ matching: 0, pairs: { length: 5 } });
    actions.setWhich("picked");
    actions.togglePair(EDGES[2]);
    actions.togglePair(EDGES[1]);
    actions.togglePair(EDGES[2]);
    actions.setOptions({ timeLimitS: 20, patience: "long" });
    const again = await kit.openPage();
    expect(again.getState().setup.choice).toMatchObject({ kind: "edge", which: "picked", size: null, letters: { corner: [sticker], edge: [] } });
    expect(again.getState().setup.chosen.map((each) => each.case)).toEqual([EDGES[1]]);
    expect(again.getState().setup.options).toEqual({ timeLimitS: 20, patience: "long", besideInverse: false, sayPairs: false });
  });

  test("a damaged or refused memory is no problem", async () => {
    const kit = await practiceKit({ connect: false });
    for (const text of ["{", "null", "7", '{"kind":"x","which":3,"letters":{"corner":["UF","ULB","UBL",4]},"picked":[],"size":11}']) {
      kit.pageStorage.setItem("smart-cube-trainer:practice", text);
      const { choice } = (await kit.openPage()).getState().setup;
      expect(choice).toMatchObject({ kind: "corner", which: "today", size: 15, minutes: 10, picked: { corner: [], edge: [] } });
      expect(choice.letters.corner).toEqual(text.includes("UBL") ? ["UBL"] : []);
    }
    vi.spyOn(kit.pageStorage, "setItem").mockImplementation(() => {
      throw new Error("synthetic");
    });
    kit.practice.actions.setKind("edge");
    expect(kit.view.setup.choice.kind).toBe("edge");
  });

  test("with its inverse, each chosen pair brings it along", async () => {
    const kit = await practiceKit({ cases: [CORNERS[0], CORNERS[1], inverseCase(CORNERS[0])], connect: false });
    const { actions } = kit.practice;
    actions.setWhich("picked");
    actions.togglePair(CORNERS[0]);
    actions.setOptions({ besideInverse: true });
    expect(kit.view.setup.chosen.map((each) => each.case)).toEqual([CORNERS[0], inverseCase(CORNERS[0])]);
  });

  test("the hold can be confirmed or changed, and a drill uses it", async () => {
    const kit = await practiceKit();
    kit.practice.actions.changeHold(true);
    kit.practice.actions.saveHold({ top: "D", front: "B" });
    await settle();
    expect(kit.view.setup).toMatchObject({ changingHold: false, hold: { top: "D", front: "B" } });
    expect((await readSettings(kit.db)).settings.hold).toEqual({ top: "D", front: "B" });
    kit.practice.actions.start();
    await kit.pass(20);
    expect(kit.drill.hold).toEqual({ top: "D", front: "B" });
  });

  test("nothing starts while a hold is being chosen or saved, and the new one is used from the moment it is shown", async () => {
    const kit = await practiceKit();
    const { actions } = kit.practice;
    actions.changeHold(true);
    actions.start();
    expect(kit.view.stage).toBe("setup");
    actions.saveHold({ top: "D", front: "B" });
    actions.start();
    // Too late to cancel.
    actions.changeHold(false);
    expect(kit.view).toMatchObject({ stage: "setup", setup: { changingHold: true, hold: WHITE_ORANGE } });
    // Starts as soon as the screen shows it, before everything is read again.
    const unsubscribe = kit.practice.subscribe(() => {
      if (kit.view.stage !== "setup" || kit.view.setup.changingHold) return;
      unsubscribe();
      expect(kit.view.setup.hold).toEqual({ top: "D", front: "B" });
      actions.start();
    });
    await settle();
    await kit.pass(20);
    expect(kit.drill.hold).toEqual({ top: "D", front: "B" });
  });

  test("a hold that cannot be saved is said, and the editor stays open", async () => {
    const kit = await practiceKit({ connect: false });
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("synthetic", "QuotaExceededError");
    });
    kit.practice.actions.changeHold(true);
    kit.practice.actions.saveHold({ top: "D", front: "B" });
    await settle();
    expect(kit.view).toMatchObject({ problem: expect.stringContaining("no space"), setup: { changingHold: true, hold: WHITE_ORANGE } });
  });

  test("missed and slowest pairs come from earlier practice, and unread data is said", async () => {
    const kit = await drilling({ cases: CORNERS.slice(0, 6) });
    const missed = await kit.wrong();
    for (let i = 0; i < 8; i++) await kit.right();
    kit.practice.actions.finish();
    await kit.pass(100);
    kit.practice.actions.toSetup();
    await settle();
    const { actions } = kit.practice;
    expect(kit.view.setup.timed).toBeGreaterThan(1);
    actions.setWhich("missed");
    expect(kit.view.setup.chosen.map((each) => each.case)).toEqual([missed]);
    actions.setWhich("slowest");
    expect(kit.view.setup.chosen).toHaveLength(kit.view.setup.timed!);
    vi.spyOn(IDBObjectStore.prototype, "getAll").mockImplementation(() => {
      throw new DOMException("synthetic", "UnknownError");
    });
    actions.refresh();
    await settle();
    expect(kit.view).toMatchObject({ status: "failed", trouble: expect.stringContaining("could not be read") });
  });

  test("starting without a cube connects it, and the first pair comes once it is in sync", async () => {
    const kit = await drilling({ connect: false });
    expect(kit.view).toMatchObject({ stage: "drill", drill: { trouble: "disconnected", prompt: null } });
    expect(kit.device.connects).toBe(1);
    await kit.connected();
    expect(kit.drill).toMatchObject({ phase: "recall", trouble: null });
    expect(kit.drill.prompt).not.toBeNull();
  });
});

describe("drilling", () => {
  test("each kind of attempt is said at once and saved as it was", async () => {
    const kit = await drilling();
    const did: [string, string][] = [];
    const first = await kit.right();
    did.push([first, "correct"]);
    expect(kit.feedback()).toMatchObject({ kind: "correct", recovered: false, hinted: false, executionMs: (kit.turnsFor(first).length - 1) * 60 });

    const missed = await kit.wrong();
    did.push([missed, "incorrect"]);
    expect(kit.feedback()).toMatchObject({ kind: "incorrect", inverse: true });
    expect(kit.drill.retry?.action).toBe("retry-last");
    // Undoing it is no attempt.
    await kit.undoLast(kit.turnsFor(inverseCase(missed)));
    expect(kit.feedback()).toMatchObject({ kind: "undone" });
    await kit.pass(UNDONE_MS);
    expect(kit.feedback()).toBeNull();

    const skipped = kit.asked;
    kit.practice.actions.skip(kit.drill.prompt!.number);
    did.push([skipped, "skipped"]);
    expect(kit.feedback()).toMatchObject({ kind: "skipped" });

    const recovered = kit.asked;
    await kit.pass(600);
    kit.turn(["F", "R", "B"]);
    await kit.pass(1200);
    expect(kit.drill).toMatchObject({ didOther: true, retry: { action: "retry" } });
    kit.turn(kit.turnsFor(recovered));
    await kit.pass(1200);
    did.push([recovered, "correct"]);
    expect(kit.feedback()).toMatchObject({ kind: "correct", recovered: true });

    await kit.pass(600);
    kit.practice.actions.showAlgorithm(kit.drill.prompt!.number);
    expect(kit.drill.prompt).toMatchObject({ shown: true, algorithm: ALGS.get(kit.asked) });
    did.push([await kit.right(), "correct"]);
    expect(kit.feedback()).toMatchObject({ kind: "correct", hinted: true });

    kit.practice.actions.finish();
    await kit.pass(100);
    const { sessions, attempts } = await kit.saved();
    expect(attempts.map((a) => [a.case, a.outcome])).toEqual(did);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ cube: "bluetooth", caseCount: 12, settings: { hold: WHITE_ORANGE } });
    expect(sessions[0].endedAt).not.toBeNull();
    expect(attempts[2].leadIn).toEqual(undo(kit.turnsFor(inverseCase(missed))));
    expect(kit.view.end).toMatchObject({ done: 4, right: 2, recovered: 1, hinted: 1, skipped: 1, notCounted: 0, settling: false });
    expect(kit.view.end.again.map((each) => each.case).sort()).toEqual([did[1][0], did[2][0], did[4][0]].sort());
  });

  test("a tap just after a pair appeared, or about an older one, does nothing", async () => {
    const kit = await drilling();
    await kit.pass(600);
    const { number } = kit.drill.prompt!;
    kit.practice.actions.skip(number);
    expect(kit.drill.prompt!.number).toBe(number + 1);
    kit.practice.actions.skip(number + 1);
    kit.practice.actions.skip(number);
    expect(kit.drill.prompt!.number).toBe(number + 1);
  });

  test("retry goes back to the missed one, or starts this one again", async () => {
    const kit = await drilling();
    const missed = await kit.wrong();
    await kit.pass(600);
    kit.practice.actions.retry(kit.drill.prompt!.number, kit.drill.retry!.action);
    expect(kit.asked).toBe(missed);
    await kit.pass(600);
    kit.turn(["F", "R"]);
    expect(kit.drill.retry!.action).toBe("retry");
    kit.practice.actions.retry(kit.drill.prompt!.number, "retry");
    expect(kit.asked).toBe(missed);
    await kit.right();
    await kit.pass(200);
    expect(await outcomes(kit)).toEqual(["incorrect", "incorrect", "correct"]);
  });

  test("pausing stops judging, and resuming goes on from the cube as it is", async () => {
    const kit = await drilling();
    await kit.pass(600);
    kit.turn(["R", "U"]);
    kit.practice.actions.pause();
    expect(kit.drill).toMatchObject({ phase: "paused", feedback: { kind: "invalid", reason: "paused", takenBack: false } });
    kit.turn(["F", "D"]);
    await kit.pass(1500);
    kit.practice.actions.resume();
    await kit.right();
    await kit.pass(200);
    expect(await outcomes(kit)).toEqual(["paused", "correct"]);
  });

  test("an algorithm that leaves the cube turned is said before and after", async () => {
    const [name] = CORNERS;
    const kit = await practiceKit({ cases: [] });
    await addAlgorithm(kit.db, cube, { source: "typed", case: name, text: `${ALGS.get(name)} y` });
    kit.practice.actions.refresh();
    await settle();
    expect(kit.view.setup.turned).toEqual([kit.view.setup.pairs[0].letters]);
    kit.practice.actions.start();
    await kit.pass(20);
    expect(kit.drill.prompt).toMatchObject({ turned: true });
    await kit.right();
    expect(kit.feedback()).toMatchObject({ kind: "correct", turned: true });
  });

  test("turning tells the screens nothing until something on them changes", async () => {
    const kit = await drilling();
    await kit.pass(600);
    kit.turn(["F"]);
    const listener = vi.fn();
    kit.practice.subscribe(listener);
    kit.turn(["R", "B", "L"]);
    kit.device.emit({ type: "gyro", quaternion: { x: 0, y: 0, z: 0, w: 1 }, angularVelocity: null });
    kit.runFrame();
    expect(listener).not.toHaveBeenCalled();
  });
});

/** GAN cubes label the state that they send at turn 255 as 0. */
describe("the cube's fault at turn 255", () => {
  test.each([["ends exactly there", 0], ["begins there, just after connecting", 1]])("an attempt that %s is confirmed and saved, and so is the next", async (_, begins) => {
    const [name] = CORNERS;
    const kit = await practiceKit({ cases: [name], connect: false });
    const turns = kit.turnsFor(name);
    kit.actions.connect();
    kit.device.faultyAt255 = true;
    kit.device.serial = begins ? 255 : 255 - turns.length;
    await kit.connected();
    kit.sendStates();
    kit.practice.actions.setSize(null);
    kit.practice.actions.start();
    await kit.pass(20);
    await kit.right();
    expect(kit.device.serial).toBe(begins ? 255 + turns.length : 255);
    // The cube is still at 255, and has sent its state several times.
    await kit.pass(3000);
    expect(await outcomes(kit)).toEqual(["correct"]);
    await kit.right();
    await kit.pass(1500);
    expect(await outcomes(kit)).toEqual(["correct", "correct"]);
    expect((await kit.saved()).attempts.map(({ moves }) => moves)).toEqual([turns, turns]);
    expect(kit.state().cube).toMatchObject({ sync: "synced", discontinuities: 0 });
  });
});

/** The owner's cube sends its state about once a second without being asked, so one can come at any moment. */
describe("a state that nobody asked for", () => {
  /** Ready to do the pair that is asked, with a cube that answers nothing by itself. */
  async function ready() {
    const kit = await drilling();
    await kit.pass(600);
    const { device } = kit;
    device.answers = false;
    const turns = kit.turnsFor(kit.asked);
    const now = () => ({ facelets: device.facelets, serial: device.serial });
    const send = ({ facelets, serial }: ReturnType<typeof now>) => device.emit({ type: "facelets", facelets, source: "device", deviceSerial: serial & 255 });
    return { kit, device, turns, now, send, last: turns.at(-1)! };
  }

  test("from before the last turn never confirms the attempt, whether it comes before or after that turn", async () => {
    for (const late of [false, true]) {
      const { kit, turns, now, send, last } = await ready();
      kit.turn(turns.slice(0, -1));
      const before = now();
      if (!late) send(before);
      kit.turn([last], 1);
      if (late) send(before);
      expect(kit.feedback()).toMatchObject({ kind: "correct" });
      await kit.pass(300);
      expect((await kit.saved()).attempts, `late: ${late}`).toEqual([]);
      send(now());
      expect(await outcomes(kit)).toEqual(["correct"]);
    }
  });

  test("between the last turns, or that overtakes the last one, spoils nothing", async () => {
    const { kit, device, turns, now, send, last } = await ready();
    kit.turn(turns.slice(0, -2));
    send(now());
    kit.turn(turns.slice(-2, -1));
    device.turn(last, { lose: true });
    send(now());
    // Nothing is claimed before the turn itself is here.
    expect(kit.drill.done).toBe(0);
    device.emit({ type: "move", move: last, hostMoveMs: kit.clock.now(), deviceSerial: device.serial & 255 });
    expect(kit.feedback()).toMatchObject({ kind: "correct" });
    send(now());
    const [attempt] = (await kit.saved()).attempts;
    expect(attempt).toMatchObject({ outcome: "correct", moves: turns });
  });

  test("just after the last turn confirms it", async () => {
    const { kit, turns, now, send } = await ready();
    kit.turn(turns);
    send(now());
    expect(await outcomes(kit)).toEqual(["correct"]);
  });

  test("shows that the last turn was lost: the attempt is never called right, and the next one is judged", async () => {
    const { kit, device, turns, now, send, last } = await ready();
    kit.turn(turns.slice(0, -1));
    const before = now();
    device.turn(last, { lose: true });
    send(before);
    expect(kit.drill.done).toBe(0);
    send(now());
    await kit.pass(2500);
    expect(kit.feedback()).toMatchObject({ kind: "invalid", reason: "moves" });
    device.answers = true;
    await kit.right();
    await kit.pass(200);
    expect(await outcomes(kit)).toEqual(["moves-missing", "correct"]);
  });

  test("every second, through a whole round", async () => {
    const kit = await drilling();
    kit.sendStates();
    const did: string[] = [];
    for (let i = 0; i < 12; i++) {
      did.push(i % 4 === 3 ? (await kit.wrong(), "incorrect") : (await kit.right(), "correct"));
      await kit.pass(37 * i);
    }
    await kit.pass(200);
    expect(await outcomes(kit)).toEqual(did);
  });
});

describe("trouble while drilling", () => {
  test("a lost connection: the attempt is not judged, and one tap goes on", async () => {
    const kit = await drilling();
    const name = kit.asked;
    await kit.pass(600);
    kit.turn(kit.turnsFor(name).slice(0, 3));
    kit.device.end("lost");
    expect(kit.drill).toMatchObject({ trouble: "disconnected", prompt: null, feedback: { kind: "invalid", reason: "connection" } });
    kit.device.turn(kit.turnsFor(name)[3], { lose: true });
    kit.actions.connect();
    await kit.connected();
    expect(kit.drill).toMatchObject({ phase: "recall", trouble: null });
    await kit.right();
    await kit.pass(200);
    expect(await outcomes(kit)).toEqual(["disconnected", "correct"]);
  });

  test("a connection lost before the cube confirmed a right one: it is taken back gently", async () => {
    const kit = await drilling();
    const name = kit.asked;
    await kit.pass(600);
    kit.turn(kit.turnsFor(name));
    expect(kit.feedback()).toMatchObject({ kind: "correct" });
    expect(kit.drill).toMatchObject({ right: 1, done: 1 });
    kit.device.end("lost");
    expect(kit.feedback()).toMatchObject({ kind: "invalid", reason: "unconfirmed", takenBack: true, count: 1 });
    expect(kit.drill).toMatchObject({ right: 0, done: 0 });
  });

  test("lost sync: the attempt is not judged, and it goes on by itself", async () => {
    const kit = await drilling();
    const name = kit.asked;
    await kit.pass(600);
    const turns = kit.turnsFor(name);
    kit.turn(turns.slice(0, 2));
    kit.device.turn(turns[2], { lose: true });
    kit.turn(turns.slice(3));
    expect(kit.drill).toMatchObject({ feedback: { kind: "invalid", reason: "moves" } });
    await kit.pass(5000);
    expect(kit.drill.trouble).toBeNull();
    expect(kit.drill.prompt).not.toBeNull();
    // The end of the old algorithm can be a false start of the new pair. Doing that still counts.
    await kit.right();
    await kit.pass(1500);
    expect(await outcomes(kit)).toEqual(["moves-missing", "correct"]);
  });

  test("a cube that stops answering holds the practice, which goes on by itself once it answers", async () => {
    const kit = await drilling();
    await kit.right();
    kit.device.answers = false;
    await kit.pass(600);
    kit.turn(["F"]);
    await kit.pass(12_000);
    expect(kit.drill).toMatchObject({ trouble: "not-answering", prompt: null, feedback: { reason: "not-answering" } });
    // "Turn one face, then tap Check cube."
    kit.turn(["U"]);
    kit.actions.requestState();
    await kit.pass(100);
    expect(kit.drill).toMatchObject({ trouble: "not-answering", prompt: null });
    kit.device.answers = true;
    await kit.pass(15_000);
    expect(kit.drill).toMatchObject({ phase: "recall", trouble: null });
    await kit.right();
    await kit.pass(200);
    expect(await outcomes(kit)).toEqual(["correct", "paused", "correct"]);
    expect(kit.device.mostOpen).toBe(1);
  });

  test("a locked phone: nothing is judged or timed meanwhile, and it goes on by itself", async () => {
    const kit = await drilling();
    const name = kit.asked;
    await kit.pass(600);
    kit.turn(kit.turnsFor(name).slice(0, 3));
    await kit.lock(() => kit.device.turn("D", { lose: true }));
    expect(kit.drill).toMatchObject({ trouble: "returning", prompt: null, feedback: { kind: "invalid", reason: "hidden" } });
    await kit.pass(100);
    expect(kit.drill).toMatchObject({ phase: "recall", trouble: null });
    await kit.right();
    await kit.pass(200);
    const { attempts } = await kit.saved();
    expect(attempts.map((a) => a.invalidReason ?? a.outcome)).toEqual(["paused", "correct"]);
    expect(attempts[1].recallMs).toBeLessThan(1000);
  });

  test("turns made while the phone was locked arrive late: they count for nothing, and he need not connect again", async () => {
    const kit = await drilling();
    kit.sendStates();
    const name = kit.asked;
    await kit.pass(600);
    kit.turn(kit.turnsFor(name).slice(0, 3));
    const { device } = kit;
    const late: (() => void)[] = [];
    await kit.lock(() => {
      for (const move of ["R", "U", "F'"] as const) {
        device.turn(move, { lose: true });
        const { serial } = device;
        late.push(() => device.emit({ type: "move", move, hostMoveMs: null, deviceSerial: serial & 255 }));
      }
    });
    for (const arrive of late) arrive();
    await kit.pass(300);
    expect(kit.drill).toMatchObject({ phase: "recall", trouble: null });
    expect(device.connects).toBe(1);
    await kit.right();
    await kit.pass(200);
    expect(await outcomes(kit)).toEqual(["paused", "correct"]);
  });

  test("hidden before the first turn: nothing is saved for it, and a glance away is enough", async () => {
    const kit = await drilling();
    await kit.pass(600);
    kit.hide(true);
    await kit.pass(500);
    kit.hide(false);
    await kit.pass(100);
    expect(kit.drill).toMatchObject({ phase: "recall", feedback: null });
    expect((await kit.saved()).attempts).toEqual([]);
  });

  test("hidden or not answering while he paused himself: it stays paused", async () => {
    const kit = await drilling();
    kit.practice.actions.pause();
    await kit.lock();
    await kit.pass(500);
    expect(kit.drill.phase).toBe("paused");
    kit.practice.actions.resume();
    await kit.pass(100);
    expect(kit.drill.phase).toBe("recall");
  });

  test("lost while hidden: he is asked to connect, not kept waiting", async () => {
    const kit = await drilling();
    kit.hide(true);
    kit.device.end("lost");
    await kit.pass(500);
    kit.hide(false);
    await kit.pass(100);
    expect(kit.drill.trouble).toBe("disconnected");
    kit.actions.connect();
    await kit.connected();
    await kit.right();
    expect(kit.drill.right).toBe(1);
  });

  test("resuming after a pause connects the cube again if it is gone", async () => {
    const kit = await drilling();
    kit.practice.actions.pause();
    kit.device.end("lost");
    expect(kit.drill).toMatchObject({ phase: "paused", trouble: "disconnected" });
    kit.practice.actions.resume();
    await kit.connected();
    expect(kit.drill.phase).toBe("recall");
  });

  test("a replaced cube: a new saved session, one result for him, and what was unconfirmed does not count", async () => {
    const kit = await drilling();
    await kit.right();
    const name = kit.asked;
    await kit.pass(600);
    kit.turn(kit.turnsFor(name));
    kit.actions.startSimulatedCube();
    expect(kit.feedback()).toMatchObject({ takenBack: true });
    kit.actions.disconnect();
    kit.lab.leavePage();
    expect(kit.drill).toMatchObject({ trouble: "disconnected" });
    kit.actions.connect();
    await kit.connected();
    await kit.right();
    kit.practice.actions.finish();
    await kit.pass(200);
    const { sessions, attempts } = await kit.saved();
    // The simulated one in between was never turned, and is kept apart from the real ones.
    expect(sessions.map((each) => each.cube).sort()).toEqual(["bluetooth", "bluetooth", "simulated"]);
    expect(attempts.filter((a) => a.outcome === "correct")).toHaveLength(2);
    expect(attempts.filter((a) => a.outcome === "invalid" && a.moves.length > 0)).toHaveLength(1);
    expect(kit.view.end).toMatchObject({ done: 2, right: 2, notCounted: 1 });
  });
});

describe("turns put back before a pair", () => {
  const PUT_BACK: [string, number, number][] = [["with 0.3 s between them", 300, 2000], ["with 2 s between them", 2000, 2000], ["at once", 0, 2000]];
  test.each(PUT_BACK)("%s: shown and saved without them, and marked", async (_, between, after) => {
    const kit = await drilling();
    await kit.right();
    await kit.pass(1000);
    const turns = kit.turnsFor(kit.asked);
    const alone = (turns.length - 1) * 60;
    const shown = kit.clock.now();
    kit.turn(["U"]);
    if (between) await kit.pass(between);
    kit.turn(["U'"]);
    await kit.pass(after);
    const before = kit.clock.now();
    kit.turn(turns);
    expect(kit.feedback()).toMatchObject({ kind: "correct", recovered: false, putBack: true, executionMs: alone });
    await kit.pass(200);
    const [first, attempt] = (await kit.saved()).attempts;
    expect(attempt).toMatchObject({ outcome: "correct", recovered: false, leadIn: ["U", "U'"], moves: turns, executionMs: alone });
    // The recall goes on until the pair begins, and is not compared with others.
    expect(attempt.recallMs).toBeGreaterThan(before - shown);
    kit.practice.actions.finish();
    await kit.pass(200);
    expect(kit.view.end).toMatchObject({ right: 2, recovered: 0, turnedBefore: 1, recallMs: first.recallMs, executionMs: (first.executionMs! + alone) / 2 });
  });

  test("an extra turn after a pair, put back after a rest, is not in the next pair's time", async () => {
    const kit = await drilling();
    await kit.pass(600);
    kit.turn(kit.turnsFor(kit.asked));
    kit.turn(["R"]);
    await kit.pass(400);
    kit.turn(["R'"]);
    await kit.pass(1500);
    const turns = kit.turnsFor(kit.asked);
    kit.turn(turns);
    await kit.pass(200);
    expect((await kit.saved()).attempts[1]).toMatchObject({ outcome: "correct", leadIn: ["R", "R'"], moves: turns, executionMs: (turns.length - 1) * 60 });
  });
});

describe("the cube is held in another way than the app thinks", () => {
  const GREEN = { top: "U", front: "F" } as const;
  /** Does what is asked as someone with green in front does it, and gives up. */
  async function misheld(kit: Kit, then: "skip" | "retry" = "skip") {
    const turns = turnsOf(ALGS.get(kit.asked)!, GREEN);
    await kit.pass(600);
    kit.turn(turns);
    await kit.pass(1700);
    const { prompt, retry } = kit.drill;
    if (kit.drill.phase === "execution") kit.practice.actions[then](prompt!.number, retry!.action);
    await kit.pass(500);
  }

  test("three wrong in a row that one hold makes right: it is offered, and nothing changes before he takes it", async () => {
    const kit = await drilling();
    for (let i = 0; i < 2; i++) await misheld(kit, i ? "skip" : "retry");
    expect(kit.drill.otherHold).toBeNull();
    await kit.pass(600);
    kit.turn(turnsOf(ALGS.get(kit.asked)!, GREEN));
    await kit.pass(1100);
    // As soon as the third is judged. Now and then such a turn happens to be another pair here.
    expect(kit.drill).toMatchObject({ otherHold: GREEN, hold: WHITE_ORANGE });
    expect((await readSettings(kit.db)).settings.hold).toEqual(WHITE_ORANGE);
    kit.practice.actions.pause();
    expect(kit.drill).toMatchObject({ phase: "paused", otherHold: GREEN });
    kit.practice.actions.useOtherHold();
    kit.practice.actions.useOtherHold();
    await kit.pass(600);
    expect((await readSettings(kit.db)).settings.hold).toEqual(GREEN);
    expect(kit.view).toMatchObject({ stage: "drill", problem: null, drill: { phase: "recall", hold: GREEN, otherHold: null, right: 0, done: 0 } });
    kit.turn(turnsOf(ALGS.get(kit.asked)!, GREEN));
    await kit.pass(200);
    expect(kit.drill.right).toBe(1);
    kit.practice.actions.finish();
    await kit.pass(2000);
    const { sessions, attempts } = await kit.saved();
    // Each keeps the hold it was judged in, and so its result.
    expect(sessions.map(({ settings }) => settings.hold.front).sort()).toEqual(["F", "L"]);
    expect(sessions.every(({ endedAt }) => endedAt !== null)).toBe(true);
    expect(attempts.filter(({ outcome }) => outcome === "correct")).toHaveLength(1);
  });

  test("not if one in between was right, or was wrong in every hold", async () => {
    for (const what of ["right", "nonsense"]) {
      const kit = await drilling();
      await misheld(kit);
      await misheld(kit);
      if (what === "right") await kit.right();
      else {
        await kit.pass(600);
        kit.turn(["F", "R", "B"]);
        await kit.pass(1200);
        kit.practice.actions.skip(kit.drill.prompt!.number);
      }
      await kit.pass(600);
      await misheld(kit);
      expect(kit.drill.otherHold, what).toBeNull();
    }
  });

  test("not for doing the inverse again and again, though a hold can make that right too", async () => {
    const kit = await drilling({ cases: CORNERS.slice(0, 1) });
    for (let i = 0; i < 5; i++) {
      await kit.pass(600);
      kit.turn(undo(kit.turnsFor(kit.asked)));
      await kit.pass(1800);
      expect(kit.feedback()).toMatchObject({ kind: "incorrect", inverse: true });
      expect(kit.drill.otherHold).toBeNull();
    }
  });

  test("also in a hold with the same piece in the buffer, where each is called another pair", async () => {
    // The cube turned about its buffer corner.
    for (const hold of [{ top: "L", front: "F" }, { top: "F", front: "U" }] as const) {
      const kit = await drilling();
      for (let i = 0; i < 3; i++) {
        expect(kit.drill.otherHold).toBeNull();
        await kit.pass(600);
        kit.turn(turnsOf(ALGS.get(kit.asked)!, hold));
        await kit.pass(1300);
        expect(kit.feedback()).toMatchObject({ kind: "incorrect", did: expect.any(String) });
      }
      expect(kit.drill.otherHold).toEqual(hold);
    }
  });

  test("if it cannot be saved, he is told, and the round goes on", async () => {
    const kit = await drilling();
    for (let i = 0; i < 3; i++) await misheld(kit);
    kit.practice.actions.pause();
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("synthetic", "QuotaExceededError");
    });
    kit.practice.actions.useOtherHold();
    await kit.pass(100);
    expect(kit.view).toMatchObject({ stage: "drill", problem: expect.stringContaining("no space"), drill: { phase: "paused", hold: WHITE_ORANGE, otherHold: GREEN } });
  });
});

describe("one pair, from another page", () => {
  test("is what Start does, once, and his own choice is kept", async () => {
    const kit = await practiceKit({ cases: [...CORNERS.slice(0, 6), ...EDGES.slice(0, 2)] });
    const { actions } = kit.practice;
    actions.setWhich("picked");
    actions.togglePair(CORNERS[1]);
    const before = kit.pageStorage.getItem("smart-cube-trainer:practice");
    const page = await kit.openPage(EDGES[1]);
    const setup = () => page.getState().setup;
    expect(setup()).toMatchObject({ only: { case: EDGES[1] }, choice: { kind: "edge" }, chosen: [{ case: EDGES[1] }] });
    page.actions.start();
    await kit.pass(100);
    expect(page.getState().drill.prompt!.letters).toBe(setup().chosen[0].letters);
    page.actions.finish();
    await kit.pass(100);
    page.actions.toSetup();
    expect(setup()).toMatchObject({ only: null, choice: { kind: "corner", which: "picked" }, chosen: [{ case: CORNERS[1] }] });
    expect(kit.pageStorage.getItem("smart-cube-trainer:practice")).toBe(before);
  });

  test("gives way to any choice he makes, and one without an algorithm is ignored", async () => {
    const kit = await practiceKit({ connect: false });
    const page = await kit.openPage(CORNERS[1]);
    page.actions.setSize(10);
    expect(page.getState().setup).toMatchObject({ only: null, chosen: { length: 10 } });
    const other = await kit.openPage(CORNERS[200]);
    expect(other.getState().setup).toMatchObject({ only: null, chosen: { length: 10 } });
  });
});

describe("the wait before judging", () => {
  test("is what he chose", async () => {
    for (const patience of ["short", "medium", "long"] as const) {
      const kit = await practiceKit();
      kit.practice.actions.setOptions({ patience });
      kit.practice.actions.start();
      await kit.pass(600);
      kit.turn(kit.turnsFor(inverseCase(kit.asked)));
      await kit.pass(PATIENCE_MS[patience] - 50);
      expect(kit.feedback(), patience).toBeNull();
      await kit.pass(100);
      expect(kit.feedback(), patience).toMatchObject({ kind: "incorrect" });
    }
  });

  test("for a single pair is never shorter than that", async () => {
    const { long } = PATIENCE_MS;
    PATIENCE_MS.long = 2500;
    try {
      const kit = await practiceKit({ cases: CORNERS.slice(0, 1) });
      kit.practice.actions.setOptions({ patience: "long" });
      kit.practice.actions.start();
      await kit.pass(600);
      kit.turn(undo(kit.turnsFor(kit.asked)));
      await kit.pass(2400);
      expect(kit.feedback()).toBeNull();
      await kit.pass(200);
      expect(kit.feedback()).toMatchObject({ kind: "incorrect" });
    } finally {
      PATIENCE_MS.long = long;
    }
  });
});

test("turns saved without notation are named in the hold they were made in, whatever the hold is now", () => {
  const name = CORNERS[3];
  const made = { top: "D", front: "B" } as const;
  const held = turnsOf(ALGS.get(name)!, { top: "U", front: "F" });
  const shown = algorithmText({ text: null, faceTurns: turnsOf(ALGS.get(name)!, made), hold: made });
  expect(shown).toEqual({ text: held.join(" "), isTurns: true });
});

describe("saving", () => {
  test("one that is refused does not hold up those after it", async () => {
    const kit = await drilling();
    await kit.right();
    const [{ id: _, sessionId: __, ...good }] = (await kit.saved()).attempts;
    const [{ id: ___, endedAt: ____, ...session }] = (await kit.saved()).sessions;
    const saver = new Saver(kit.db, () => session, () => {});
    const record = { ...good, startFacelets: good.startFacelets! };
    saver.add({ ...record, number: 0 });
    saver.add({ ...record, number: 2 });
    await settle();
    expect(saver.view).toEqual({ problem: null, waiting: 0, lost: 1 });
    expect((await kit.saved()).attempts.map((each) => each.number)).toEqual([1, 2]);
  });

  const refuse = () =>
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("synthetic", "QuotaExceededError");
    });

  test("that fails is said, does not stop practice, and is made good with the next one", async () => {
    const kit = await drilling();
    const put = refuse();
    await kit.right();
    await settle();
    expect(kit.view.saving).toMatchObject({ problem: expect.stringContaining("no space"), waiting: 1 });
    await kit.right();
    await settle();
    expect(kit.view.saving.waiting).toBe(2);
    put.mockRestore();
    await kit.right();
    await settle();
    expect(kit.view.saving).toEqual({ problem: null, waiting: 0, lost: 0 });
    expect((await kit.saved()).attempts.map((a) => a.number)).toEqual([1, 2, 3]);
  });

  test("can be tried again after the end, also once another drill was started", async () => {
    const kit = await drilling();
    const put = refuse();
    await kit.right();
    kit.practice.actions.finish();
    await kit.pass(200);
    kit.practice.actions.practiseAgain("same");
    await kit.pass(100);
    expect(kit.view).toMatchObject({ stage: "drill", saving: { waiting: 1 } });
    put.mockRestore();
    kit.practice.actions.saveAgain();
    expect((await kit.saved()).attempts).toHaveLength(1);
    expect(kit.view.saving.problem).toBeNull();
  });

  test("an algorithm deleted meanwhile does not matter", async () => {
    const kit = await drilling();
    for (const { id } of await listAlgorithms(kit.db)) await deleteAlgorithm(kit.db, id);
    await kit.right();
    expect((await kit.saved()).attempts).toHaveLength(1);
  });
});

describe("leaving", () => {
  /** What the Lab keeps going for a connected cube: its check and its clock. */
  const LAB_TIMERS = 2;
  const stages: [string, (kit: Kit) => Promise<void> | void, string[]][] = [
    ["setting up", () => {}, []],
    ["the first pair shown", (kit) => (kit.practice.actions.start(), kit.pass(600)), []],
    ["half-way through a pair", async (kit) => (kit.practice.actions.start(), await kit.pass(600), kit.turn(["F", "R"])), ["stopped"]],
    ["a pair just done and not confirmed", async (kit) => (kit.practice.actions.start(), await kit.pass(600), kit.turn(kit.turnsFor(kit.asked))), ["correct"]],
    ["undone just now", async (kit) => (kit.practice.actions.start(), await kit.pass(20), await kit.undoLast(kit.turnsFor(inverseCase(await kit.wrong())))), ["incorrect", "stopped"]],
    ["paused", async (kit) => (kit.practice.actions.start(), await kit.right(), kit.practice.actions.pause()), ["correct"]],
    ["the page hidden", async (kit) => (kit.practice.actions.start(), await kit.right(), kit.practice.setHidden(true)), ["correct"]],
    ["checking after it was hidden", async (kit) => (kit.practice.actions.start(), await kit.right(), kit.practice.setHidden(true), kit.practice.setHidden(false)), ["correct"]],
    ["the end", async (kit) => (kit.practice.actions.start(), await kit.right(), kit.practice.actions.finish()), ["correct"]],
  ];
  test.each(stages)("%s: at most the attempt in progress is lost, and nothing is left", async (_, reach, saved) => {
    const kit = await practiceKit();
    await reach(kit);
    if (_ === "setting up") kit.practice.actions.changeHold(true);
    const listener = vi.fn();
    kit.practice.subscribe(listener);
    kit.practice.close();
    kit.lab.leavePage();
    await kit.pass(2000);
    expect(await outcomes(kit)).toEqual(saved);
    for (const session of (await kit.saved()).sessions) expect(session.endedAt).not.toBeNull();
    expect(kit.clock.waiting).toBe(LAB_TIMERS);
    expect(listener).not.toHaveBeenCalled();
    // Only the regular checks go on: one a second after the last turn, then one every 5 seconds.
    const { asks } = kit.device;
    await kit.pass(20_000);
    expect(kit.device.asks - asks).toBe(4);
    kit.turn(["R", "U"]);
    await kit.pass(100);
    expect(await outcomes(kit)).toEqual(saved);
  });

  test("while disconnected, connecting or not answered", async () => {
    for (const how of ["disconnected", "connecting", "not answered"]) {
      const kit = await drilling();
      await kit.right();
      if (how === "not answered") {
        kit.device.answers = false;
        await kit.pass(15_000);
        expect(kit.drill.trouble).toBe("not-answering");
      } else kit.device.end("lost");
      if (how === "connecting") kit.actions.connect();
      kit.practice.close();
      kit.lab.leavePage();
      await kit.pass(2000);
      expect((await outcomes(kit))[0]).toBe("correct");
      if (how === "not answered") kit.device.end("lost");
      await kit.pass(20_000);
      expect(kit.clock.waiting, how).toBe(0);
    }
  });
});

test("one tap practises the missed ones, or the same again", async () => {
  const kit = await drilling();
  const missed = await kit.wrong();
  await kit.right();
  kit.practice.actions.finish();
  await kit.pass(100);
  kit.practice.actions.practiseAgain("missed");
  await kit.pass(100);
  expect(kit.view.stage).toBe("drill");
  expect(kit.asked).toBe(missed);
  expect(kit.drill).toMatchObject({ right: 0, done: 0, feedback: null });
  kit.practice.actions.finish();
  await kit.pass(100);
  kit.practice.actions.practiseAgain("same");
  await kit.pass(100);
  await kit.right();
  await kit.pass(100);
  const { sessions } = await kit.saved();
  // "Same" is what he has just done, and nothing was turned in the second round.
  expect(sessions.map((each) => each.caseCount).sort()).toEqual([1, 12]);
});
