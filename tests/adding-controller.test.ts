// The page for adding an algorithm without its screens: the real taking.ts, Lab controller and database, and a made-up cube.
import { IDBObjectStore } from "fake-indexeddb";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Adding } from "../src/app/adding/controller";
import { caseIn, detailOf } from "../src/app/adding/wanted";
import type { QuarterTurn } from "../src/cube/moves";
import { addAlgorithm, setMainAlgorithm } from "../src/storage/algorithms";
import { readSettings, saveSettings } from "../src/storage/settings";
import { inverseCase } from "../src/training/cases";
import { addingKit, CORNER, EDGE, HOLD, type AddingKit } from "./adding-kit";
import { ANSWER_MS, cube } from "./lab-kit";
import { ALGS, settle } from "./practice-kit";
import { turnsOf, undo } from "./training-helpers";

afterEach(() => void vi.restoreAllMocks());

const typed = (name: string, text = ALGS.get(name)!) => ({ source: "typed", case: name, text }) as const;
/** Does the same as the made-up one, with other turns. */
const another = (name: string) => `${ALGS.get(name)} (R U R' U')6`;

describe("from Start to saved", () => {
  test.each([["corner", CORNER], ["edge", EDGE]])("a %s pair, from a cube that is not solved", async (kind, name) => {
    const kit = await addingKit();
    kit.turn(["R", "U", "F'"]);
    const turns = kit.turnsFor(name);
    await kit.take(turns);
    const { result } = kit;
    expect(result).toMatchObject({ pair: { case: name, kind }, hold: HOLD, turns: { count: turns.length }, asked: null, same: null, others: [], main: "new", canSave: true });
    expect(result.notations!.length).toBeGreaterThan(0);
    // Nothing is saved before he says so.
    expect(await kit.saved()).toEqual([]);
    await kit.save();
    const text = result.notations![0].text;
    expect(kit.stage("saved")).toMatchObject({ pair: { case: name }, text, isMain: true, endsTurned: false, mainFailed: false });
    expect(await kit.saved()).toMatchObject([{ source: "cube", case: name, text, faceTurns: turns, hold: HOLD, isMain: true }]);
    // The next one starts with one tap.
    await kit.take(kit.turnsFor(EDGE === name ? CORNER : EDGE));
    await kit.save();
    expect(await kit.saved()).toHaveLength(2);
  });

  test("says go only once the cube has answered, and shows the turns as they come", async () => {
    const kit = await addingKit();
    kit.adding.actions.start();
    expect(kit.phase).toBe("wait");
    kit.clock.advance(ANSWER_MS - 1);
    expect(kit.phase).toBe("wait");
    kit.clock.advance(1);
    expect(kit.stage("doing")).toMatchObject({ phase: "go", hold: HOLD, turns: { text: "", count: 0 } });
    // By place: orange is in front.
    kit.turn(["L", "L", "F'"]);
    expect(kit.stage("doing").turns).toEqual({ text: "F2 R'", count: 3 });
    kit.adding.actions.done();
    expect(kit.phase).toBe("check");
  });

  test("a double tap on Save saves once, and what he chose cannot change meanwhile", async () => {
    const kit = await addingKit();
    await kit.take(kit.turnsFor(CORNER));
    const text = kit.result.notations![0].text;
    kit.adding.actions.save();
    kit.adding.actions.save();
    kit.adding.actions.type("R");
    kit.adding.actions.start();
    expect(kit.adding.mayLeave()).toBe(false);
    await settle();
    expect(await kit.saved()).toMatchObject([{ text }]);
    kit.stage("saved");
  });

  test("a save that he confirmed is finished even if the page goes", async () => {
    const kit = await addingKit();
    await kit.take(kit.turnsFor(CORNER));
    kit.adding.actions.save();
    kit.adding.close();
    await settle();
    expect(await kit.saved()).toHaveLength(1);
  });

  test("a failed save keeps the result and can be tried again", async () => {
    const kit = await addingKit();
    await kit.take(kit.turnsFor(CORNER));
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("synthetic", "QuotaExceededError");
    });
    await kit.save();
    expect(kit.view.problem).toContain("no space left");
    expect(kit.view.saving).toBe(false);
    expect(kit.result.canSave).toBe(true);
    put.mockRestore();
    await kit.save();
    expect(kit.view.problem).toBeNull();
    kit.stage("saved");
  });
});

/** GAN cubes label the state that they send at turn 255 as 0. */
describe("the cube's fault at turn 255", () => {
  test.each([["ends exactly there", false], ["begins there, just after connecting", true]])("an algorithm that %s is taken and saved, and so is the next", async (_, begins) => {
    const kit = await addingKit({ connect: false });
    const turns = kit.turnsFor(CORNER);
    kit.actions.connect();
    kit.device.faultyAt255 = true;
    kit.device.serial = begins ? 255 : 255 - turns.length;
    kit.device.succeed();
    kit.clock.advance(ANSWER_MS);
    await kit.take(turns);
    expect(kit.device.serial).toBe(begins ? 255 + turns.length : 255);
    expect(kit.result).toMatchObject({ pair: { case: CORNER }, turns: { count: turns.length }, canSave: true });
    await kit.save();
    await kit.take(kit.turnsFor(EDGE));
    await kit.save();
    const saved = await kit.saved();
    expect(saved).toHaveLength(2);
    for (const name of [CORNER, EDGE]) expect(saved.find((each) => each.case === name)!.faceTurns).toEqual(kit.turnsFor(name));
    expect(kit.state().cube.discontinuities).toBe(0);
  });
});

describe("the notation", () => {
  test("his own is checked, saved only if it is right, and anything else he taps wins again", async () => {
    const kit = await addingKit();
    await kit.take(kit.turnsFor(CORNER));
    const { actions } = kit.adding;
    actions.type("R U");
    expect(kit.result).toMatchObject({ choice: "typed", canSave: false, check: { ok: false } });
    await kit.save();
    expect(await kit.saved()).toEqual([]);
    actions.type("(");
    expect(kit.result.canSave).toBe(false);
    actions.type(ALGS.get(CORNER)!);
    expect(kit.result.check).toEqual({ ok: true, asPerformed: true, endsTurned: false });
    actions.type(`${another(CORNER)} y`);
    expect(kit.result.check).toEqual({ ok: true, asPerformed: false, endsTurned: true });
    actions.choose(0);
    expect(kit.result).toMatchObject({ choice: 0, canSave: true });
    actions.choose("typed");
    await kit.save();
    expect(kit.stage("saved")).toMatchObject({ text: `${another(CORNER)} y`, endsTurned: true });
    expect((await kit.saved())[0].faceTurns).toEqual(kit.turnsFor(CORNER));
  });

  test("an emptied field goes back to the best suggestion", async () => {
    const kit = await addingKit();
    await kit.take(kit.turnsFor(CORNER));
    kit.adding.actions.type("R");
    kit.adding.actions.type("  ");
    expect(kit.result).toMatchObject({ choice: 0, check: null, canSave: true });
  });
});

describe("what is not a pair is never offered", () => {
  const cases: [string, (kit: AddingKit) => QuarterTurn[], string][] = [
    ["half of it", (kit) => kit.turnsFor(CORNER).slice(0, 4), "other"],
    ["one and its undoing", (kit) => [...kit.turnsFor(CORNER), ...undo(kit.turnsFor(CORNER))], "nothing"],
    ["one turn too many", (kit) => [...kit.turnsFor(CORNER), "R"], "other"],
    ["two pairs of different kinds", (kit) => [...kit.turnsFor(CORNER), ...kit.turnsFor(EDGE)], "other"],
  ];
  test.each(cases)("%s", async (_, moves, kind) => {
    const kit = await addingKit();
    await kit.take(moves(kit));
    expect(kit.stage("other").does.kind).toBe(kind);
    expect(kit.adding.isUnsaved).toBe(false);
    await kit.save();
    expect(await kit.saved()).toEqual([]);
    // One tap to try again, from the state the cube is in now.
    await kit.take(kit.turnsFor(CORNER));
    expect(kit.result.pair.case).toBe(CORNER);
  });

  test("a cycle that leaves the buffer alone is named with its places", async () => {
    const kit = await addingKit();
    // Turned away and back, the same cycle is at other places.
    await kit.take(["F'", ...kit.turnsFor(CORNER), "F"]);
    const { does, buffers } = kit.stage("other");
    expect(does).toMatchObject({ kind: "misses-buffer", pieces: "corner" });
    expect(does.kind === "misses-buffer" && does.cycle.map((name) => [...name].sort().join(""))).not.toContain("FRU");
    expect(buffers.corner).toBe("UFR");
  });
});

describe("something is missing", () => {
  test("done before any turn: goes on, and says so until the first turn", async () => {
    const kit = await addingKit();
    kit.go();
    await kit.finish();
    expect(kit.stage("doing")).toMatchObject({ phase: "go", note: "too-soon" });
    kit.turn(kit.turnsFor(CORNER));
    expect(kit.stage("doing").note).toBeNull();
    await kit.finish();
    expect(kit.result.pair.case).toBe(CORNER);
  });

  test("done before his first turn has arrived: says that he has to tap it again", async () => {
    const kit = await addingKit();
    kit.go();
    kit.adding.actions.done();
    kit.device.turn("R");
    expect(kit.stage("doing")).toMatchObject({ phase: "go", note: "late" });
    kit.turn(["U"]);
    expect(kit.stage("doing").note).toBe("late");
    kit.adding.actions.done();
    expect(kit.stage("doing").note).toBeNull();
  });

  test("a lost turn: refused, and the turns that arrived stay in view", async () => {
    const kit = await addingKit();
    kit.go();
    const turns = kit.turnsFor(CORNER);
    kit.turn(turns.slice(0, 3));
    kit.device.turn(turns[3], { lose: true });
    kit.turn(turns.slice(4));
    kit.adding.actions.done();
    kit.clock.advance(12_000);
    await settle();
    const { message, turns: shown } = kit.stage("failed");
    expect(message).toMatch(/turns may be missing/i);
    expect(shown.count).toBe(3);
    expect(kit.checksRun()).toBe(true);
    await kit.take(kit.turnsFor(CORNER));
    expect(kit.result.pair.case).toBe(CORNER);
  });

  test("a done that was too early: not a pair, and turns after it are told of", async () => {
    const kit = await addingKit();
    const turns = kit.turnsFor(CORNER);
    await kit.take(turns.slice(0, 5));
    expect(kit.stage("other").turnedSince).toBe(false);
    kit.turn(turns.slice(5));
    expect(kit.stage("other").turnedSince).toBe(true);
    await kit.take(turns);
    expect(kit.result.turnedSince).toBe(false);
    kit.turn(["R"]);
    expect(kit.result.turnedSince).toBe(true);
    // It is still what was done before Done.
    await kit.save();
    expect((await kit.saved())[0].faceTurns).toEqual(turns);
  });

  test("Again in the middle starts afresh", async () => {
    const kit = await addingKit();
    kit.go();
    kit.turn(["R", "U"]);
    await kit.take(kit.turnsFor(EDGE));
    expect(kit.result.pair.case).toBe(EDGE);
    expect(kit.device.mostOpen).toBe(1);
  });
});

describe("pairs that he has already", () => {
  test("others stay, and the main one is the one he chose", async () => {
    for (const choice of ["old", "new"] as const) {
      const kit = await addingKit({ prepare: (db) => addAlgorithm(db, cube, typed(CORNER, another(CORNER))) });
      const [old] = await kit.saved();
      await kit.take(kit.turnsFor(CORNER));
      expect(kit.result).toMatchObject({ others: [{ id: old.id, isMain: true }], main: old.id, same: null });
      if (choice === "new") kit.adding.actions.chooseMain("new");
      await kit.save();
      const all = await kit.saved();
      expect(all).toHaveLength(2);
      expect(all.find(({ isMain }) => isMain)!.source).toBe(choice === "new" ? "cube" : "typed");
      expect(kit.stage("saved").isMain).toBe(choice === "new");
    }
  });

  test("the same turns: says so, offers nothing to save, and loses nothing by leaving", async () => {
    const kit = await addingKit({ prepare: (db) => addAlgorithm(db, cube, typed(CORNER)) });
    await kit.take(kit.turnsFor(CORNER));
    expect(kit.result).toMatchObject({ same: { text: ALGS.get(CORNER), isMain: true }, canSave: false });
    await kit.save();
    expect(await kit.saved()).toHaveLength(1);
    expect(kit.adding.mayLeave()).toBe(true);
  });

  test("a notation that is saved for other turns is refused", async () => {
    const kit = await addingKit({ prepare: (db) => addAlgorithm(db, cube, typed(CORNER, another(CORNER))) });
    await kit.take(kit.turnsFor(CORNER));
    kit.adding.actions.type(another(CORNER));
    expect(kit.result.check).toMatchObject({ ok: false, message: expect.stringContaining("already saved") });
  });

  test("a change in another tab just before Save is shown first", async () => {
    const kit = await addingKit();
    await kit.take(kit.turnsFor(CORNER));
    await addAlgorithm(kit.db, cube, typed(CORNER, another(CORNER)));
    await kit.save();
    expect(kit.view.problem).toContain("another tab");
    expect(kit.result.others).toHaveLength(1);
    expect(await kit.saved()).toHaveLength(1);
    await kit.save();
    expect(await kit.saved()).toHaveLength(2);
  });

  test("the same one saved in another tab just before Save is not saved twice", async () => {
    const kit = await addingKit();
    await kit.take(kit.turnsFor(CORNER));
    await addAlgorithm(kit.db, cube, typed(CORNER));
    await kit.save();
    expect(kit.result.same).not.toBeNull();
    expect(kit.view.problem).toBeNull();
    expect(await kit.saved()).toHaveLength(1);
  });

  test("if the main one cannot be changed, it is saved and he is told", async () => {
    const kit = await addingKit({ prepare: (db) => addAlgorithm(db, cube, typed(CORNER, another(CORNER))) });
    await kit.take(kit.turnsFor(CORNER));
    kit.adding.actions.chooseMain("new");
    const { put } = IDBObjectStore.prototype;
    let puts = 0;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: unknown) {
      if (++puts > 1) throw new DOMException("synthetic", "QuotaExceededError");
      return put.call(this, value);
    } as typeof put);
    await kit.save();
    expect(kit.stage("saved")).toMatchObject({ isMain: false, mainFailed: true });
    expect(await kit.saved()).toHaveLength(2);
  });

  test("none of them is the main one: the new one becomes it, unless he chooses", async () => {
    const kit = await addingKit({
      prepare: async (db) => {
        const first = await addAlgorithm(db, cube, typed(CORNER, another(CORNER)));
        const second = await addAlgorithm(db, cube, typed(CORNER, `${another(CORNER)} (U F U' F')6`));
        if (!first.ok || !second.ok) throw new Error("not saved");
        await setMainAlgorithm(db, second.value.id);
        await new Promise<void>((done) => {
          const tx = db.transaction("algorithms", "readwrite");
          tx.objectStore("algorithms").delete(second.value.id);
          tx.oncomplete = () => done();
        });
      },
    });
    const [old] = await kit.saved();
    await kit.take(kit.turnsFor(CORNER));
    expect(kit.result.main).toBe("new");
    kit.adding.actions.chooseMain(old.id);
    await kit.save();
    expect((await kit.saved()).filter(({ isMain }) => isMain).map(({ id }) => id)).toEqual([old.id]);
  });
});

describe("a pair that he came for", () => {
  test("another one or the inverse is told apart, and saving the right one ends it", async () => {
    const kit = await addingKit({ wanted: CORNER });
    expect(kit.view.wanted).toMatchObject({ case: CORNER });
    await kit.take(kit.turnsFor(EDGE));
    expect(kit.result.asked).toBe("other");
    await kit.save();
    expect(kit.view.wanted).not.toBeNull();
    await kit.take(undo(kit.turnsFor(CORNER)));
    expect(kit.result).toMatchObject({ asked: "inverse", pair: { case: inverseCase(CORNER) } });
    await kit.save();
    await kit.take(kit.turnsFor(CORNER));
    expect(kit.result.asked).toBe("this");
    await kit.save();
    expect(kit.view.wanted).toBeNull();
  });

  test("the address takes only real pairs, and only those of a buffer in use count", async () => {
    expect(caseIn(detailOf(CORNER))).toBe(CORNER);
    for (const detail of [null, "", "AB", "UFR-UFR-UBL", "UFR>UBL", "<b>-x-y"]) expect(caseIn(detail)).toBeNull();
    const kit = await addingKit({ wanted: "UBL>UBR>UFL" });
    expect(kit.view.wanted).toBeNull();
  });
});

describe("starting without a cube", () => {
  test("one tap connects, then waits for the state, then goes", async () => {
    const kit = await addingKit({ connect: false });
    kit.adding.actions.start();
    expect(kit.stage("ready").waiting).toBe(true);
    expect(kit.device.connects).toBe(1);
    kit.device.succeed();
    expect(kit.phase).toBe("wait");
    // The state, and then the answer to the attempt's own request.
    kit.clock.advance(3 * ANSWER_MS);
    expect(kit.phase).toBe("go");
  });

  test("if he cancels, or it does not connect, nothing starts by itself later", async () => {
    for (const end of [(kit: AddingKit) => kit.adding.actions.cancel(), (kit: AddingKit) => kit.device.end("cancelled"), (kit: AddingKit) => kit.device.fail("synthetic")]) {
      const kit = await addingKit({ connect: false });
      kit.adding.actions.start();
      end(kit);
      expect(kit.stage("ready").waiting).toBe(false);
      if (kit.device.status === "disconnected") kit.actions.connect();
      kit.device.succeed();
      kit.clock.advance(1000);
      expect(kit.stage("ready").waiting).toBe(false);
    }
  });

  test("a cube that never sends its state ends it with a reason", async () => {
    const kit = await addingKit({ connect: false });
    kit.adding.actions.start();
    kit.device.answers = false;
    kit.device.succeed();
    kit.clock.advance(11_000);
    expect(kit.stage("failed").message).toContain("not known yet");
  });
});

/** Brings an attempt to a phase. */
const reach = {
  wait: (kit: AddingKit) => kit.adding.actions.start(),
  go: (kit: AddingKit) => {
    kit.go();
    kit.turn(["R", "U"]);
  },
  check: (kit: AddingKit) => {
    reach.go(kit);
    kit.adding.actions.done();
  },
};
const PHASES = ["wait", "go", "check"] as const;

describe("every way out lets the regular checks go on", () => {
  const toReplace = (kit: AddingKit) => kit.replace();
  const ways: [string, (kit: AddingKit) => void, "ready" | "failed" | null][] = [
    ["Cancel", (kit) => kit.adding.actions.cancel(), "ready"],
    ["the back gesture", (kit) => expect(kit.adding.mayLeave()).toBe(false), "ready"],
    ["closing the page", (kit) => kit.adding.close(), null],
    ["a lost connection", (kit) => kit.device.end("lost"), "failed"],
    ["a replaced cube", toReplace, "failed"],
    ["a sleep", (kit) => kit.sleep(), "failed"],
  ];
  const all = ways.flatMap(([name, go, stage]) => PHASES.map((phase) => [name, phase, go, stage] as const));
  test.each(all)("%s, in the phase %s", async (_, phase, go, stage) => {
    const kit = await addingKit();
    reach[phase](kit);
    expect(kit.phase).toBe(phase);
    go(kit);
    if (stage) kit.stage(stage);
    if (go === toReplace) expect(kit.stage("failed").message).toContain("The cube was changed");
    expect(kit.checksRun()).toBe(true);
    if (stage) {
      // And the next one works.
      await kit.take(kit.turnsFor(CORNER));
      expect(kit.result.pair.case).toBe(CORNER);
      kit.adding.close();
      kit.clock.advance(1000);
    }
    // The regular check, and the beat that notices a sleep.
    expect(kit.clock.waiting).toBe(2);
  });

  test("a closed page no longer follows the cube", async () => {
    const kit = await addingKit();
    const { getState, actions, pauseChecks, followCube } = kit.lab;
    const stop = vi.fn();
    const lab = { getState, actions, pauseChecks, followCube: (...args: Parameters<typeof followCube>) => ({ ...followCube(...args), stop }) } as unknown as typeof kit.lab;
    const { db, clock } = kit;
    new Adding({ db, cube, lab, clock, wanted: null, askToKeepData: async () => true, builtIn: false }).close();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test("they are paused meanwhile, or this would prove nothing", async () => {
    const kit = await addingKit();
    kit.go();
    kit.turn(["R"]);
    expect(kit.checksRun()).toBe(false);
  });

  test("a result, a refusal and a saved one do not pause them either", async () => {
    const kit = await addingKit();
    await kit.take(["R", "U"]);
    kit.stage("other");
    expect(kit.checksRun()).toBe(true);
    await kit.take(kit.turnsFor(CORNER));
    expect(kit.checksRun()).toBe(true);
    await kit.save();
    kit.stage("saved");
    expect(kit.checksRun()).toBe(true);
  });
});

describe("a finished one that is not saved", () => {
  test("Again asks first, and so does leaving", async () => {
    const kit = await addingKit();
    const { adding } = kit;
    await kit.take(kit.turnsFor(CORNER));
    adding.actions.start();
    expect(kit.view.question).toBe("again");
    adding.actions.keep();
    expect(kit.result.pair.case).toBe(CORNER);
    expect(adding.mayLeave()).toBe(false);
    expect(kit.view.question).toBe("leave");
    // Back answers the question with "keep".
    expect(adding.mayLeave()).toBe(false);
    expect(kit.view.question).toBeNull();
    adding.actions.start();
    adding.actions.loseAndStart();
    kit.clock.advance(200);
    expect(kit.phase).toBe("go");
  });

  test("it outlives a lost connection, a replaced cube, a sleep and a changed buffer, and can still be saved", async () => {
    const kit = await addingKit();
    const turns = kit.turnsFor(CORNER);
    await kit.take(turns);
    kit.sleep();
    kit.device.end("lost");
    kit.replace();
    await saveSettings(kit.db, { cornerBuffer: "UBL" }, (await readSettings(kit.db)).settings);
    kit.adding.actions.refresh();
    await settle();
    expect(kit.result.pair.case).toBe(CORNER);
    await kit.save();
    expect(await kit.saved()).toMatchObject([{ case: CORNER, faceTurns: turns }]);
  });

  test("once it is saved, he can leave", async () => {
    const kit = await addingKit();
    expect(kit.adding.mayLeave()).toBe(true);
    await kit.take(kit.turnsFor(CORNER));
    await kit.save();
    expect(kit.adding.mayLeave()).toBe(true);
  });
});

test("the hold is that of the settings when he starts, and can be changed before", async () => {
  const kit = await addingKit();
  expect(kit.view).toMatchObject({ hold: HOLD, holdChosen: true });
  kit.adding.actions.changeHold(true);
  expect(kit.adding.mayLeave()).toBe(false);
  expect(kit.view.changingHold).toBe(false);
  kit.adding.actions.changeHold(true);
  kit.adding.actions.saveHold({ top: "U", front: "F" });
  await settle();
  expect(kit.view).toMatchObject({ hold: { top: "U", front: "F" }, changingHold: false });
  kit.go();
  await saveSettings(kit.db, { hold: HOLD }, (await readSettings(kit.db)).settings);
  kit.adding.actions.refresh();
  await settle();
  kit.turn(["R"]);
  expect(kit.stage("doing")).toMatchObject({ hold: { top: "U", front: "F" }, turns: { text: "R" } });
});

test("nothing starts while a hold is being chosen or saved, and the new one is used from the moment it is shown", async () => {
  const kit = await addingKit();
  const { actions } = kit.adding;
  const green = { top: "U", front: "F" } as const;
  actions.changeHold(true);
  actions.start();
  expect(kit.view).toMatchObject({ stage: { name: "ready", waiting: false }, changingHold: true });
  actions.saveHold(green);
  actions.start();
  actions.changeHold(false);
  expect(kit.view).toMatchObject({ stage: { name: "ready", waiting: false }, changingHold: true, hold: HOLD });
  const unsubscribe = kit.adding.subscribe(() => {
    if (kit.view.changingHold) return;
    unsubscribe();
    expect(kit.view.hold).toEqual(green);
    actions.start();
  });
  await settle();
  kit.clock.advance(200);
  kit.turn(turnsOf(ALGS.get(CORNER)!, green));
  await kit.finish();
  expect(kit.result).toMatchObject({ hold: green, pair: { case: CORNER } });
});

test("a hold that cannot be saved: he is told, and nothing starts until it is settled", async () => {
  const kit = await addingKit();
  const { actions } = kit.adding;
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
    throw new DOMException("synthetic", "QuotaExceededError");
  });
  actions.changeHold(true);
  actions.saveHold({ top: "U", front: "F" });
  await settle();
  actions.start();
  expect(kit.view).toMatchObject({ stage: { name: "ready", waiting: false }, changingHold: true, hold: HOLD, problem: expect.stringContaining("no space") });
  actions.changeHold(false);
  kit.go();
  expect(kit.stage("doing").hold).toEqual(HOLD);
  vi.restoreAllMocks();
});

test("while Start waits for the cube, the hold cannot be opened, because it would start with the old one", async () => {
  const kit = await addingKit({ connect: false });
  kit.adding.actions.start();
  kit.adding.actions.changeHold(true);
  expect(kit.view).toMatchObject({ stage: { name: "ready", waiting: true }, changingHold: false });
});

test("a late answer to a request from before Start is not taken for the state at Start", async () => {
  const kit = await addingKit();
  kit.device.answers = false;
  kit.turn(["R"]);
  // The regular checks ask after the turn, and get nothing for so long that they give up.
  const { length } = kit.device.sent;
  kit.clock.advance(4500);
  const before = kit.device.sent.length - length;
  expect(before).toBeGreaterThan(0);
  kit.adding.actions.start();
  // Each of those may still be answered, and that answer may be older than Start.
  for (let i = 0; i < before; i++) {
    kit.device.report();
    expect(kit.phase).toBe("wait");
  }
  kit.device.answers = true;
  kit.clock.advance(8000);
  expect(kit.phase).toBe("go");
});

test("states that nobody asked for, once a second as the owner's cube sends them, do no harm", async () => {
  const kit = await addingKit();
  const send = () => {
    kit.device.report();
    kit.clock.setTimeout(send, 1000);
  };
  kit.clock.setTimeout(send, 30);
  for (const name of [CORNER, EDGE, inverseCase(CORNER)]) {
    kit.adding.actions.start();
    kit.clock.advance(1500);
    expect(kit.phase).toBe("go");
    kit.turn(kit.turnsFor(name), 130);
    kit.adding.actions.done();
    kit.clock.advance(1500);
    await kit.finish();
    expect(kit.result.pair.case).toBe(name);
    await kit.save();
  }
  expect((await kit.saved()).map(({ faceTurns }) => faceTurns)).toHaveLength(3);
});