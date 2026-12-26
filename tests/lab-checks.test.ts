// Regular checks of the cube's state, `confirmNow`, and what a recording claims about its
// start and end. Every cube and address is synthetic.
import { describe, expect, test } from "vitest";
import { CHECK_AFTER_TURN_MS, CHECK_MS, CONFIRM_MS, hasUnsavedRecording, PAUSE_MS, type Confirmation } from "../src/app/lab";
import { MAC_KEY } from "../src/app/macStore";
import { STATE_REQUEST_TIMEOUT_MS } from "../src/app/types";
import { readCapture } from "../src/capture/file";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMove, solvedState, toFacelets } from "../src/cube/state";
import { movesBetween } from "../src/device/tracker";
import type { CubeCommand } from "../src/device/types";
import { cube, fileOf, INFO, ScriptedCube, settle, setUp } from "./lab-kit";

const MAC = "AA:BB:CC:DD:EE:01"; // synthetic
const ANSWER_MS = 40;

/** Has a real state, loses turns when told to, and answers after `ANSWER_MS`. */
class AnsweringCube extends ScriptedCube {
  truth = solvedState(cube);
  serial = 0;
  answers = true;
  /** Requests sent and not answered yet, and the most there ever were. */
  open = 0;
  mostOpen = 0;
  get facelets() {
    return toFacelets(this.truth);
  }
  override async send(command: CubeCommand) {
    this.sent.push(command);
    if (command === "requestFacelets" && this.answers && this.answer.status === "sent") {
      this.mostOpen = Math.max(this.mostOpen, ++this.open);
      this.clock.setTimeout(() => {
        this.open--;
        if (this.status === "connected") this.report();
      }, ANSWER_MS);
    }
    return this.answer;
  }
  report() {
    this.emit({ type: "facelets", facelets: this.facelets, source: "device", deviceSerial: this.serial & 255 });
  }
  turn(move: QuarterTurn, { lose = false } = {}) {
    this.truth = applyMove(this.truth, move);
    this.serial++;
    if (!lose) this.emit({ type: "move", move, hostMoveMs: this.clock.now(), deviceSerial: this.serial & 255 });
  }
}

/** Connected and in sync, with the first answer just in. */
function start() {
  let device!: AnsweringCube;
  const kit = setUp({ createBluetoothCube: () => (device = new AnsweringCube(kit.clock)) });
  kit.actions.connect();
  device.succeed();
  kit.clock.advance(ANSWER_MS);
  expect(kit.state().cube).toMatchObject({ sync: "synced", request: "idle" });
  const asks = device.asks;
  return {
    ...kit,
    device,
    /** Checks since now. */
    checks: () => device.asks - asks,
    right: () => kit.state().cube.current?.facelets === device.facelets,
  };
}

describe("checks while in sync", () => {
  test("every 5 seconds after the last snapshot, whoever asked for it", () => {
    const { clock, checks, device, actions } = start();
    clock.advance(CHECK_MS - 1);
    expect(checks()).toBe(0);
    clock.advance(1);
    expect(checks()).toBe(1);
    clock.advance(ANSWER_MS + 3000);
    actions.requestState();
    clock.advance(ANSWER_MS + CHECK_MS - 1);
    expect(checks()).toBe(2);
    clock.advance(1 + ANSWER_MS + 2000);
    expect(checks()).toBe(3);
    device.report(); // By itself, as Gen3 and Gen4 cubes may.
    clock.advance(CHECK_MS - 1);
    expect(checks()).toBe(3);
    clock.advance(1);
    expect(checks()).toBe(4);
  });

  test("once, a second after the last turn", () => {
    const { clock, checks, device } = start();
    for (let i = 0; i < 4; i++) {
      device.turn("R");
      clock.advance(600);
    }
    expect(checks()).toBe(0);
    clock.advance(CHECK_AFTER_TURN_MS - 600);
    expect(checks()).toBe(1);
    clock.advance(ANSWER_MS + CHECK_MS - 1);
    expect(checks()).toBe(1);
    clock.advance(1);
    expect(checks()).toBe(2);
  });

  test("also if a snapshot came sooner, because a turn after it could still be lost", () => {
    const { clock, checks, device, right } = start();
    device.turn("R");
    clock.advance(100);
    device.report();
    device.turn("U", { lose: true });
    clock.advance(CHECK_AFTER_TURN_MS - 101);
    expect([checks(), right()]).toEqual([0, false]);
    clock.advance(1 + ANSWER_MS);
    expect([checks(), right()]).toEqual([1, true]);
  });

  test("also during turns that never stop", () => {
    const { clock, checks, device, state } = start();
    for (let i = 0; i < 160; i++) {
      device.turn(i % 2 ? "R" : "U");
      clock.advance(125);
    }
    expect(checks()).toBe(3);
    expect(state().cube).toMatchObject({ sync: "synced", moveCount: 160, discontinuities: 0 });
  });

  test("a lost turn with nothing after it is put right, and still checked while it is awaited", () => {
    const { clock, checks, device, state, right } = start();
    device.turn("R");
    device.turn("U", { lose: true });
    expect(right()).toBe(false);
    clock.advance(CHECK_AFTER_TURN_MS + ANSWER_MS);
    expect(right()).toBe(true);
    expect(state().cube).toMatchObject({ sync: "synced", missedMoves: 1 });
    // Another one goes missing while the first is awaited.
    device.turn("F", { lose: true });
    const before = checks();
    clock.advance(CHECK_MS + ANSWER_MS);
    expect(checks()).toBe(before + 1);
    expect(right()).toBe(true);
  });

  test("nothing shows, and the log and messages stay as they are, while all is well", () => {
    const { clock, checks, state, seen } = start();
    const { log, connection } = state();
    const count = seen.length;
    clock.advance(60_000);
    expect(checks()).toBeGreaterThan(10);
    expect(seen.length).toBeGreaterThan(count);
    for (const each of seen.slice(count)) {
      expect(each.cube).toMatchObject({ request: "idle", sync: "synced", lastReportMatched: expect.any(Boolean) });
      expect(each.message).toBeNull();
      expect(each.log).toBe(log);
      expect(each.connection).toBe(connection);
    }
  });

  test("a check that finds something is in the log, and so is every answer to Check cube", () => {
    const { clock, device, state, actions } = start();
    const count = () => state().log.events.length;
    const before = count();
    device.turn("U", { lose: true });
    clock.advance(CHECK_MS + ANSWER_MS);
    expect(count()).toBe(before + 1);
    actions.requestState();
    clock.advance(ANSWER_MS);
    expect(count()).toBe(before + 2);
  });

  test("a recording has every answer, so that its replay can check itself", () => {
    const { clock, state, actions, checks } = start();
    actions.startRecording();
    clock.advance(20_000);
    expect(state().recording.eventCount).toBe(checks());
    expect(checks()).toBeGreaterThan(3);
  });

  test("no answer in 3 seconds: one more at once, then not answering, then slowly until it answers", () => {
    const { clock, checks, device, state } = start();
    device.answers = false;
    clock.advance(CHECK_MS);
    expect(checks()).toBe(1);
    clock.advance(STATE_REQUEST_TIMEOUT_MS - 1);
    expect(checks()).toBe(1);
    clock.advance(1);
    expect(checks()).toBe(2);
    clock.advance(STATE_REQUEST_TIMEOUT_MS - 1);
    expect(state().cube.request).toBe("idle");
    clock.advance(1);
    expect(state().cube.request).toBe("unanswered");
    expect(checks()).toBe(2);
    device.turn("R"); // Turns alone do not show that the state is right.
    clock.advance(4999);
    expect(checks()).toBe(2);
    expect(state().cube.request).toBe("unanswered");
    device.answers = true;
    clock.advance(1 + ANSWER_MS);
    expect(checks()).toBe(3);
    expect(state().cube.request).toBe("idle");
  });

  test("one lost answer is not mentioned", () => {
    const { clock, device, seen } = start();
    device.answers = false;
    clock.advance(CHECK_MS);
    device.answers = true;
    clock.advance(20_000);
    expect(seen.some(({ cube }) => cube.request === "unanswered")).toBe(false);
  });

  test("a check that cannot be sent counts as one without an answer, without asking in a loop", async () => {
    const { clock, device, state, checks } = start();
    device.answer = { status: "failed", message: "synthetic" };
    clock.advance(CHECK_MS);
    await settle();
    expect(checks()).toBe(1);
    clock.advance(STATE_REQUEST_TIMEOUT_MS);
    await settle();
    clock.advance(STATE_REQUEST_TIMEOUT_MS);
    expect(state()).toMatchObject({ cube: { request: "unanswered" }, message: null });
    expect(checks()).toBe(2);
  });

  test("not while the page is hidden, and soon after it is shown", () => {
    const { lab, clock, checks, device } = start();
    clock.advance(4000);
    lab.setHidden(true);
    clock.advance(3000);
    expect(checks()).toBe(0);
    lab.setHidden(false);
    clock.advance(0);
    expect(checks()).toBe(1);
    clock.advance(ANSWER_MS);
    // Out of sync too.
    lab.setHidden(true);
    device.turn("U", { lose: true });
    device.turn("R");
    clock.advance(4000);
    expect(checks()).toBe(1);
  });

  test("hiding the page while a check is on its way does not end as not answering", () => {
    const { lab, clock, checks, device, state } = start();
    device.answers = false;
    clock.advance(CHECK_MS);
    lab.setHidden(true);
    clock.advance(4000);
    lab.setHidden(false);
    expect(state().cube.request).toBe("idle");
    expect(checks()).toBe(1);
    clock.advance(0);
    expect(checks()).toBe(2);
  });

  test("not in a replay, and not after disconnecting", async () => {
    const { actions, clock, state, device, checks } = start();
    actions.startRecording();
    clock.advance(500);
    actions.stopRecording();
    clock.advance(ANSWER_MS);
    actions.exportRecording();
    actions.disconnect();
    expect(clock.waiting).toBeLessThanOrEqual(1); // Only the timer for the recording's length, which ends itself.
    const before = checks();
    clock.advance(20_000);
    expect(clock.waiting).toBe(0);
    expect(checks()).toBe(before);
    actions.loadReplay(fileOf(JSON.stringify(readFile(actions, state))));
    await settle();
    clock.advance(20_000);
    expect(clock.waiting).toBe(0);
    expect(device.asks).toBeGreaterThan(0);
  });

  test("Check cube joins a check on its way, and shows it", () => {
    const { clock, checks, actions, state, device } = start();
    clock.advance(CHECK_MS);
    expect([checks(), state().cube.request]).toEqual([1, "idle"]);
    actions.requestState();
    expect([checks(), state().cube.request]).toEqual([1, "waiting"]);
    clock.advance(ANSWER_MS);
    expect(state().cube.request).toBe("idle");
    expect(device.mostOpen).toBe(1);
  });
});

/** A small valid file, without going through downloads. */
function readFile(_actions: unknown, _state: unknown) {
  const kit = setUp();
  kit.actions.startSimulatedCube();
  kit.actions.startRecording();
  kit.actions.stopRecording();
  kit.actions.exportRecording();
  return JSON.parse(kit.files[0].text);
}

describe("confirmNow", () => {
  const ask = (lab: ReturnType<typeof start>["lab"]) => {
    const result: { answer?: Confirmation | null } = {};
    void lab.confirmNow().then((answer) => (result.answer = answer));
    return result;
  };

  test("asks at once, without showing it, and gives the tracking with the cube's state", async () => {
    const { lab, clock, checks, seen } = start();
    const count = seen.length;
    const result = ask(lab);
    expect(checks()).toBe(1);
    clock.advance(ANSWER_MS);
    await settle();
    expect(result.answer).toMatchObject({ confirmed: true, tracking: { status: "synced", source: "device", serial: 0 } });
    expect(seen.slice(count).every(({ cube }) => cube.request === "idle")).toBe(true);
    // It restarts the regular pace.
    clock.advance(CHECK_MS - 1);
    expect(checks()).toBe(1);
  });

  test("an answer to an older request does not count: another request follows it", async () => {
    const { lab, clock, checks, device } = start();
    clock.advance(CHECK_MS);
    expect(checks()).toBe(1);
    clock.advance(ANSWER_MS / 2);
    const result = ask(lab);
    const second = ask(lab);
    expect(checks()).toBe(1);
    clock.advance(ANSWER_MS / 2);
    await settle();
    expect(result.answer).toBeUndefined();
    expect(checks()).toBe(2);
    device.turn("U", { lose: true });
    clock.advance(ANSWER_MS);
    await settle();
    expect(result.answer).toMatchObject({ confirmed: true, tracking: { serial: 1 } });
    expect(second.answer).toBe(result.answer);
    expect(checks()).toBe(2);
    expect(device.mostOpen).toBe(1);
  });

  test("two answers give the moves between them, safe to save", async () => {
    const { lab, clock, device } = start();
    const first = ask(lab);
    clock.advance(ANSWER_MS);
    for (const move of ["R", "U'", "F"] as const) (device.turn(move), clock.advance(300));
    const second = ask(lab);
    clock.advance(ANSWER_MS);
    await settle();
    const between = movesBetween(first.answer!.tracking, second.answer!.tracking);
    expect(between).toMatchObject({ status: "complete", moves: [{ move: "R" }, { move: "U'" }, { move: "F" }] });
  });

  test("null without a cube, after two tries without an answer, and when the cube goes or the page sleeps", async () => {
    expect(await setUp().lab.confirmNow()).toBeNull();
    const kit = start();
    const { lab, clock, device, checks, actions } = kit;
    device.answers = false;
    const silent = ask(lab);
    clock.advance(2 * STATE_REQUEST_TIMEOUT_MS - 1);
    await settle();
    expect([silent.answer, checks()]).toEqual([undefined, 2]);
    clock.advance(1);
    await settle();
    expect(silent.answer).toBeNull();

    const slept = ask(lab);
    clock.stall(PAUSE_MS + 1);
    actions.dismissMessage();
    await settle();
    expect(slept.answer).toBeNull();

    const lost = ask(lab);
    device.end("lost");
    await settle();
    expect(lost.answer).toBeNull();
    actions.connect();
    device.succeed();
    const replaced = ask(lab);
    actions.startSimulatedCube();
    await settle();
    expect(replaced.answer).toBeNull();
    const closed = ask(lab);
    lab.close();
    await settle();
    expect(closed.answer).not.toBeUndefined();
  });

  test("a snapshot from before a sleep does not answer what was asked after it", async () => {
    const { lab, clock, device, state } = start();
    clock.stall(PAUSE_MS + 1);
    // The first thing to arrive. It makes the app notice the sleep and ask.
    const before = device.asks;
    device.report();
    expect(device.asks).toBe(before + 1);
    expect(state().cube.request).toBe("waiting");
    const result = ask(lab);
    clock.advance(ANSWER_MS);
    await settle();
    expect([result.answer, device.asks]).toEqual([undefined, before + 2]);
    clock.advance(ANSWER_MS);
    await settle();
    expect(result.answer).toMatchObject({ confirmed: true });
  });

  test("a state that is not a cube does not confirm anything", async () => {
    const { lab, clock, device } = start();
    device.answers = false;
    const result = ask(lab);
    device.emit({ type: "facelets", facelets: "U".repeat(54), source: "device", deviceSerial: 0 });
    clock.advance(0);
    await settle();
    expect(result.answer).toMatchObject({ confirmed: false, tracking: { status: "lost" } });
  });

  test("a cube that cannot be asked gives null at once", async () => {
    const { lab, actions, cubes } = setUp();
    actions.connect();
    const commands = { ...INFO.capabilities.commands, requestFacelets: false };
    cubes[0].succeed({ ...INFO, capabilities: { ...INFO.capabilities, commands } });
    expect(await lab.confirmNow()).toBeNull();
  });
});

describe("pauseChecks", () => {
  /** Paused, with the number of requests by others that were reported. */
  function paused() {
    const kit = start();
    let others = 0;
    const pause = kit.lab.pauseChecks(() => others++);
    return { ...kit, pause, others: () => others };
  }

  test("nothing asks by itself until resumed, whatever happens", () => {
    const { lab, clock, checks, device, pause, others, actions, state } = paused();
    clock.advance(20_000);
    device.turn("R");
    clock.advance(3000);
    device.turn("U", { lose: true });
    device.turn("F");
    clock.advance(20_000);
    expect(state().cube.sync).toBe("lost");
    lab.setHidden(true);
    clock.advance(PAUSE_MS + 1);
    lab.setHidden(false);
    device.end("lost");
    actions.connect();
    device.succeed();
    clock.advance(20_000);
    expect([checks(), others()]).toEqual([0, 0]);
    pause.resume();
    clock.advance(1000);
    expect(checks()).toBe(1);
    expect(state().cube.sync).toBe("synced");
    pause.resume();
    pause.request();
    clock.advance(CHECK_MS);
    expect(checks()).toBe(2);
  });

  test("resuming in sync goes on with the regular checks, at once if one is overdue", () => {
    const { clock, checks, pause } = paused();
    clock.advance(20_000);
    pause.resume();
    clock.advance(0);
    expect(checks()).toBe(1);
    clock.advance(ANSWER_MS + CHECK_MS);
    expect(checks()).toBe(2);
  });

  test("its own requests go out one for one, are not reported, and are not repeated", () => {
    const { clock, checks, device, pause, others } = paused();
    pause.request();
    clock.advance(ANSWER_MS);
    expect(checks()).toBe(1);
    device.answers = false;
    pause.request();
    clock.advance(20_000);
    expect([checks(), others()]).toEqual([2, 0]);
  });

  test("asked while a request is on its way, it follows that one, once", () => {
    const { clock, checks, device, pause } = paused();
    pause.request();
    pause.request();
    pause.request();
    expect(checks()).toBe(1);
    clock.advance(ANSWER_MS);
    expect(checks()).toBe(2);
    clock.advance(ANSWER_MS);
    device.answers = false;
    pause.request();
    clock.advance(1000);
    pause.request();
    clock.advance(STATE_REQUEST_TIMEOUT_MS - 1000);
    expect(checks()).toBe(4);
    clock.advance(20_000);
    expect(checks()).toBe(4);
    expect(device.mostOpen).toBe(1);
  });

  test("one that waited does not go out after the connection was lost", () => {
    const { clock, checks, device, pause, actions } = paused();
    pause.request();
    pause.request();
    device.end("lost");
    pause.request();
    actions.connect();
    device.succeed();
    clock.advance(20_000);
    expect(checks()).toBe(1);
  });

  test("every other request is reported before it is sent, with its repeats", () => {
    const { lab, clock, device, pause, others, actions, checks } = paused();
    actions.requestState();
    expect(others()).toBe(1);
    clock.advance(ANSWER_MS);
    actions.startRecording();
    clock.advance(ANSWER_MS);
    actions.stopRecording();
    clock.advance(ANSWER_MS);
    expect([others(), checks()]).toEqual([3, 3]);
    device.answers = false;
    void lab.confirmNow();
    clock.advance(20_000);
    expect([others(), checks()]).toEqual([5, 5]);
    const seen: number[] = [];
    const second = lab.pauseChecks(() => seen.push(device.asks));
    seen.length = 0;
    const asks = device.asks;
    pause.request();
    expect(seen).toEqual([asks]);
    second.resume();
  });

  test("requests from before the pause that may still be answered are reported at once", () => {
    const { lab, clock, device } = start();
    const count = () => {
      let others = 0;
      lab.pauseChecks(() => others++).resume();
      return others;
    };
    expect(count()).toBe(0);
    device.answers = false;
    clock.advance(CHECK_MS);
    expect(count()).toBe(1);
    clock.advance(STATE_REQUEST_TIMEOUT_MS);
    expect(count()).toBe(2);
    device.report();
    expect(count()).toBe(1);
    lab.setHidden(true);
    clock.advance(PAUSE_MS - 1000);
    lab.setHidden(false);
    clock.advance(0);
    device.report();
    device.report();
    expect(count()).toBe(0);
  });

  test("a check on its way when paused is not repeated", () => {
    const { lab, clock, device, checks } = start();
    device.answers = false;
    clock.advance(CHECK_MS);
    lab.pauseChecks(() => {});
    clock.advance(20_000);
    expect(checks()).toBe(1);
  });
});

describe("the start and end of a recording", () => {
  const saved = ({ actions, files }: ReturnType<typeof start>) => {
    actions.exportRecording();
    const result = readCapture(files.at(-1)!.text);
    if (!result.ok) throw new Error(result.problems.join());
    return result.capture;
  };

  test("the last turn is lost just before Stop: the cube is asked, and the end is right", () => {
    const kit = start();
    const { actions, clock, device, state } = kit;
    actions.startRecording();
    clock.advance(ANSWER_MS);
    device.turn("R");
    clock.advance(200);
    device.turn("U", { lose: true });
    actions.stopRecording();
    // Stopped for the user at once.
    expect(state().recording).toMatchObject({ status: "stopped", endChecked: null });
    clock.advance(ANSWER_MS);
    expect(state().recording).toMatchObject({ status: "stopped", endChecked: true, endState: { facelets: device.facelets, source: "device" } });
    const capture = saved(kit);
    expect(capture.endState?.facelets).toBe(device.facelets);
    expect(capture.events.at(-1)).toMatchObject({ type: "facelets", facelets: device.facelets });
  });

  test("a turn lost after a check, just before Stop, is found too", () => {
    const { actions, clock, device, state } = start();
    actions.startRecording();
    device.turn("R");
    clock.advance(CHECK_AFTER_TURN_MS + ANSWER_MS);
    device.turn("U", { lose: true });
    actions.stopRecording();
    clock.advance(ANSWER_MS);
    expect(state().recording).toMatchObject({ endChecked: true, endState: { facelets: device.facelets } });
  });

  test("no answer within a second: the end is not called checked, and later events are left out", () => {
    const kit = start();
    const { actions, clock, device, state } = kit;
    actions.startRecording();
    clock.advance(ANSWER_MS);
    device.turn("R");
    device.answers = false;
    actions.stopRecording();
    const { durationMs } = state().recording;
    clock.advance(CONFIRM_MS - 1);
    expect(state().recording.endChecked).toBeNull();
    clock.advance(1);
    expect(state().recording).toMatchObject({ endChecked: false, startChecked: true, durationMs, endState: { facelets: device.facelets, source: "accumulated" } });
    const count = state().recording.eventCount;
    device.report();
    device.turn("U");
    expect(state().recording).toMatchObject({ endChecked: false, eventCount: count });
    expect(saved(kit).events).toHaveLength(count);
  });

  test("a turn lost just before the start: the start is what the cube says", () => {
    const kit = start();
    const { actions, clock, device, state } = kit;
    device.turn("R");
    device.turn("U", { lose: true });
    actions.startRecording();
    expect(state().recording).toMatchObject({ status: "recording", startChecked: null });
    clock.advance(ANSWER_MS);
    expect(state().recording).toMatchObject({ startChecked: true, startState: { facelets: device.facelets, source: "device" } });
    actions.stopRecording();
    clock.advance(ANSWER_MS);
    expect(saved(kit).startState?.facelets).toBe(device.facelets);
  });

  test("a turn before the start is confirmed: checked only if everything joins up", () => {
    for (const lose of [false, true]) {
      const { actions, clock, device, state } = start();
      const before = device.facelets;
      if (lose) device.turn("U", { lose });
      actions.startRecording();
      device.turn("R");
      clock.advance(ANSWER_MS);
      expect(state().recording).toMatchObject({ startChecked: !lose, startState: { facelets: before } });
    }
  });

  test("a turn that goes missing before the start is confirmed leaves it unchecked", () => {
    const { actions, clock, device, state } = start();
    clock.advance(CHECK_MS); // A check is on its way, so the start needs a second request.
    actions.startRecording();
    device.turn("R");
    device.turn("U", { lose: true });
    clock.advance(2 * ANSWER_MS);
    expect(state().cube).toMatchObject({ sync: "synced", missedMoves: 1, lastReportMatched: true });
    expect(state().recording.startChecked).toBe(false);
  });

  test("no answer at the start is said after a second, and the recording goes on", () => {
    const { actions, clock, device, state } = start();
    device.answers = false;
    actions.startRecording();
    clock.advance(CONFIRM_MS);
    expect(state().recording).toMatchObject({ status: "recording", startChecked: false });
    device.report();
    expect(state().recording.startChecked).toBe(false);
  });

  test("saving, losing the cube or another cube ends the wait at once, with the state as it was", () => {
    for (const act of ["save", "lose", "replace", "sleep"] as const) {
      const { actions, clock, device, state } = start();
      actions.startRecording();
      clock.advance(ANSWER_MS);
      device.turn("R");
      actions.stopRecording();
      const count = state().recording.eventCount;
      if (act === "save") actions.exportRecording();
      if (act === "lose") device.end("lost");
      if (act === "replace") actions.startSimulatedCube();
      if (act === "sleep") (clock.stall(PAUSE_MS + 1), actions.dismissMessage());
      expect(state().recording, act).toMatchObject({ status: "stopped", endChecked: false, eventCount: count, endState: { facelets: device.facelets } });
      clock.advance(5000);
      expect(state().recording.eventCount).toBe(count);
    }
  });

  test("an answer that was too late for one recording does not confirm the next", () => {
    const { actions, clock, device, state } = start();
    actions.startRecording();
    clock.advance(ANSWER_MS);
    device.answers = false;
    actions.stopRecording();
    clock.advance(CONFIRM_MS);
    actions.discardRecording();
    actions.startRecording();
    actions.stopRecording();
    device.report();
    expect(state().recording).toMatchObject({ status: "stopped", endChecked: null });
    device.report();
    expect(state().recording).toMatchObject({ endChecked: true });
  });

  test("throwing it away while the cube is asked leaves nothing behind", () => {
    const { actions, clock, state } = start();
    actions.startRecording();
    actions.stopRecording();
    actions.discardRecording();
    clock.advance(5000);
    expect(state().recording).toMatchObject({ status: "none", eventCount: 0, startChecked: null, endChecked: null });
  });

  test("stopped right after a sleep: the end is asked for, and the break counts", async () => {
    const kit = start();
    const { actions, clock, device, state } = kit;
    actions.startRecording();
    device.turn("R");
    clock.advance(ANSWER_MS);
    clock.stall(PAUSE_MS + 1);
    device.turn("U", { lose: true });
    actions.stopRecording();
    clock.advance(3 * ANSWER_MS);
    expect(state().recording).toMatchObject({ endChecked: true, discontinuities: 1, endState: { facelets: device.facelets } });
  });

  test("without an answer after a sleep the end is unknown, and its replay does not claim to know it", async () => {
    const kit = start();
    const { actions, clock, device, state, files } = kit;
    actions.startRecording();
    device.turn("R");
    clock.advance(ANSWER_MS);
    device.answers = false;
    clock.stall(PAUSE_MS + 1);
    actions.stopRecording();
    clock.advance(CONFIRM_MS);
    expect(state().recording).toMatchObject({ endState: null, endChecked: false });
    actions.exportRecording();
    actions.loadReplay(fileOf(files[0].text));
    await settle();
    actions.playReplay();
    clock.advance(100);
    expect(state()).toMatchObject({ replay: { status: "playing" }, cube: { sync: "synced" } });
    clock.advance(10_000);
    expect(state()).toMatchObject({ replay: { status: "finished" }, cube: { sync: "lost", syncReason: "missing-moves" } });
  });
});

test("a sent file counts as unsaved until someone has seen it, and changing the details starts again", () => {
  const { actions, state } = setUp();
  actions.confirmFile();
  expect(state().recording.fileSeen).toBe(false);
  actions.startSimulatedCube();
  actions.startRecording();
  actions.stopRecording();
  actions.confirmFile();
  expect(hasUnsavedRecording(state())).toBe(true);
  actions.exportRecording();
  expect(state().recording).toMatchObject({ exported: true, fileSeen: false });
  expect(hasUnsavedRecording(state())).toBe(true);
  actions.confirmFile();
  expect(hasUnsavedRecording(state())).toBe(false);
  actions.exportRecording();
  expect(hasUnsavedRecording(state())).toBe(true);
  actions.confirmFile();
  actions.editRecording({ notes: "more" });
  expect(state().recording).toMatchObject({ exported: false, fileSeen: false });
});

describe("rules that had no test", () => {
  test("a late failure to send does not spoil a newer request", async () => {
    const { actions, device, state, clock } = start();
    const fails: (() => void)[] = [];
    device.send = (command) => {
      device.sent.push(command);
      return new Promise((resolve) => fails.push(() => resolve({ status: "failed", message: "synthetic" })));
    };
    actions.requestState();
    device.report();
    actions.requestState();
    expect(fails).toHaveLength(2);
    fails[0]();
    await settle();
    expect(state()).toMatchObject({ cube: { request: "waiting" }, message: null });
    clock.advance(STATE_REQUEST_TIMEOUT_MS);
    expect(state().cube.request).toBe("unanswered");
  });

  const file = () => fileOf(JSON.stringify(readFile(null, null)));

  test("a file still being read gives way to Connect cube", async () => {
    const { actions, device, state } = start();
    // The same device object, so that nothing else puts the file aside.
    device.end("lost");
    actions.loadReplay(file());
    actions.connect();
    await settle();
    expect(state()).toMatchObject({ connection: { kind: "bluetooth", status: "connecting" }, replay: { status: "none" } });
  });

  test("a file still being read gives way to a recording", async () => {
    const { actions, state } = start();
    actions.loadReplay(file());
    actions.startRecording();
    await settle();
    expect(state()).toMatchObject({ connection: { kind: "bluetooth" }, recording: { status: "recording" }, message: null });
  });

  test("replacing a cube that waits for its address answers it, and closes the prompt for good", async () => {
    const { actions, cubes, state, storage } = setUp();
    const given: unknown[] = [];
    const request = () => void cubes[0].options.requestMac!({ deviceName: "GAN-SYNTHETIC", isRetry: false }).then((mac) => given.push(mac));
    actions.connect();
    request();
    await settle();
    expect(state().macPrompt).not.toBeNull();
    actions.startSimulatedCube();
    await settle();
    expect([given, state().macPrompt]).toEqual([[null], null]);
    // A late request from the old cube gets nothing, not even a saved address.
    storage.setItem(MAC_KEY, MAC);
    request();
    storage.removeItem(MAC_KEY);
    request();
    await settle();
    expect([given, state().macPrompt]).toEqual([[null, null, null], null]);
  });

  test("the end of a replay is told at once, not at the next frame", async () => {
    const { actions, clock, seen, state } = setUp();
    actions.loadReplay(file());
    await settle();
    actions.playReplay();
    clock.advance(1000);
    expect(state().replay.status).toBe("finished");
    expect(seen.at(-1)!.replay.status).toBe("finished");
  });

  test("an address forgotten while connecting is not saved again", async () => {
    const { actions, cubes, state, storage } = setUp();
    storage.setItem(MAC_KEY, MAC);
    actions.connect();
    void cubes[0].options.requestMac!({ deviceName: "GAN-SYNTHETIC", isRetry: false });
    await settle();
    actions.forgetMac();
    cubes[0].succeed();
    await settle();
    expect(state()).toMatchObject({ macRemembered: false, connection: { status: "connected" } });
    expect(storage.length).toBe(0);
  });
});
