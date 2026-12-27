// `followCube`, and the trainer and `taking.ts` driven by it through the real controller. All synthetic.
import { describe, expect, test, vi } from "vitest";
import { hasLiveCube, PAUSE_MS, REMIND_MS, type CubeNews, type Following, type PausedChecks, type SmartCubeLab } from "../src/app/lab";
import type { QuarterTurn } from "../src/cube/moves";
import { movesBetween } from "../src/device/tracker";
import { createTaking, nextCallAt as nextTakingAt, step as stepTaking, viewOf, type Taking, type TakingInput } from "../src/learn/taking";
import { pairOfCase } from "../src/training/cases";
import { seededRandom } from "../src/training/choose";
import { createSession, nextCallAt, step, type Ended, type Session, type SessionInput } from "../src/training/session";
import { DEFAULT_SETTINGS } from "../src/training/settings";
import { ANSWER_MS, AnsweringCube, cube, fileOf, setUp } from "./lab-kit";
import { madeUpAlgs, turnsOf, WALL, WHITE_GREEN } from "./training-helpers";

/** Connected and in sync. `cubes` has every made-up Bluetooth cube so far. */
function start() {
  const cubes: AnsweringCube[] = [];
  const kit = setUp({ createBluetoothCube: () => (cubes.push(new AnsweringCube(kit.clock)), cubes.at(-1)!) });
  const connect = () => {
    kit.actions.connect();
    cubes.at(-1)!.succeed();
    kit.clock.advance(ANSWER_MS);
    expect(kit.state().cube.sync).toBe("synced");
    return cubes.at(-1)!;
  };
  const device = connect();
  return {
    ...kit,
    device,
    cubes,
    connect,
    /** The page sleeps, and the cube may be turned meanwhile. */
    sleep(meanwhile = () => {}) {
      kit.lab.setHidden(true);
      meanwhile();
      kit.clock.stall(PAUSE_MS + 1000);
      kit.lab.setHidden(false);
    },
    /** Another Bluetooth cube, by way of the simulated one. */
    replace() {
      kit.actions.startSimulatedCube();
      kit.actions.disconnect();
      kit.lab.leavePage();
      return connect();
    },
  };
}

const nameOf = (news: CubeNews) => (news.type !== "event" ? news.type : news.event.type === "connection" ? news.event.status : news.event.type);
const lateErrors = () => vi.spyOn(globalThis, "queueMicrotask").mockImplementation(() => {});

describe("what followCube tells", () => {
  test("nothing at first, but the tracking now, or null without a live cube", () => {
    const { lab } = setUp();
    const listener = vi.fn();
    expect(lab.followCube(listener).tracking).toBeNull();
    const live = start();
    const { tracking } = live.lab.followCube(listener);
    expect(tracking).toMatchObject({ status: "synced", serial: 0 });
    expect(listener).not.toHaveBeenCalled();
  });

  test("each event in order with its tracking, once the state shows it, and joined to the first tracking", () => {
    const { lab, device, clock, state } = start();
    const heard: CubeNews[] = [];
    const { tracking } = lab.followCube((news) => {
      heard.push(news);
      if (news.type === "event") {
        // A regular check that finds nothing new is not in the log.
        if (news.event.type === "move") expect(state().cube.lastMove).toBe(news.event);
        expect(state().cube.sync).toBe(news.tracking.status);
      }
    });
    for (const move of ["R", "U", "F'"] as const) device.turn(move);
    clock.advance(1000 + ANSWER_MS);
    expect(heard.map(nameOf)).toEqual(["move", "move", "move", "facelets"]);
    const last = heard.at(-1)!;
    if (last.type !== "event") throw new Error("no event");
    const between = movesBetween(tracking!, last.tracking);
    expect(between.status === "complete" && between.moves.map(({ move }) => move)).toEqual(["R", "U", "F'"]);
  });

  test("losing the connection and coming back, but nothing of the gyro", () => {
    const { lab, device, actions, clock, frames } = start();
    const heard: string[] = [];
    lab.followCube((news) => heard.push(nameOf(news)));
    device.emit({ type: "gyro", quaternion: { x: 0, y: 0, z: 0, w: 1 }, angularVelocity: null });
    expect(frames.size).toBe(1);
    device.end("lost");
    actions.connect();
    device.succeed();
    clock.advance(ANSWER_MS);
    expect(heard).toEqual(["disconnected", "connecting", "connected", "facelets"]);
  });

  test("a sleep, before the cube is asked again and before the event that woke the page", () => {
    const { lab, device, clock, sleep } = start();
    const heard: [string, number, string][] = [];
    lab.followCube((news) => heard.push([nameOf(news), device.asks, news.type === "replaced" ? "" : news.tracking.status]));
    const { asks } = device;
    sleep();
    expect(heard).toEqual([["slept", asks, "lost"]]);
    expect(device.asks).toBe(asks + 1);
    clock.advance(ANSWER_MS);
    heard.length = 0;
    // This time nothing but a turn shows that time has passed.
    clock.stall(PAUSE_MS + 1);
    device.turn("R");
    expect(heard.map(([name]) => name)).toEqual(["slept", "move"]);
  });

  test("a follower that asks when it hears of a sleep makes one request, not two", async () => {
    const { lab, device, clock, sleep } = start();
    let answer: ReturnType<SmartCubeLab["confirmNow"]> | undefined;
    lab.followCube((news) => {
      if (news.type === "slept") answer = lab.confirmNow();
    });
    const { asks } = device;
    sleep();
    expect(device.asks).toBe(asks + 1);
    clock.advance(ANSWER_MS);
    expect(await answer).toMatchObject({ confirmed: true });
    expect(device.mostOpen).toBe(1);
  });

  test("a replaced cube once, when the state shows the new one, and nothing more from the old one", () => {
    const { lab, device, actions, state } = start();
    const heard: string[] = [];
    lab.followCube((news) => heard.push(`${nameOf(news)} ${state().connection.kind}`));
    actions.startSimulatedCube();
    expect(heard.slice(0, 4)).toEqual(["replaced simulated", "connecting simulated", "connected simulated", "facelets simulated"]);
    heard.length = 0;
    device.turn("R");
    expect(heard).toEqual([]);
    actions.turnSimulatedCube("R");
    expect(heard).toEqual(["move simulated"]);
  });

  test("closing, and leaving a page with the simulated cube, count as replaced", () => {
    const { lab, actions } = start();
    actions.startSimulatedCube();
    const heard: string[] = [];
    lab.followCube((news) => heard.push(nameOf(news)));
    lab.leavePage();
    expect(heard).toEqual(["replaced"]);
    lab.close();
    expect(heard).toEqual(["replaced"]);
    const other = start();
    other.lab.followCube((news) => heard.push(nameOf(news)));
    other.lab.close();
    expect(heard).toEqual(["replaced", "replaced"]);
  });

  test("a replay replaces the cube and tells nothing itself, and the next cube is told of again", async () => {
    const { lab, device, actions, clock, files, state, connect } = start();
    actions.startRecording();
    clock.advance(ANSWER_MS);
    device.turn("R");
    actions.stopRecording();
    clock.advance(ANSWER_MS);
    actions.exportRecording();
    const heard: string[] = [];
    lab.followCube((news) => heard.push(nameOf(news)));
    actions.loadReplay(fileOf(files[0].text));
    await vi.waitFor(() => expect(state().replay.status).toBe("paused"));
    expect(heard).toEqual(["replaced"]);
    expect(lab.followCube(() => {}).tracking).toBeNull();
    actions.playReplay();
    clock.advance(10_000);
    expect(state().replay.status).toBe("finished");
    expect(state().cube.moveCount).toBe(1);
    actions.disconnect();
    expect(heard).toEqual(["replaced"]);
    connect();
    expect(heard).toEqual(["replaced", "connecting", "connected", "facelets"]);
  });
});

describe("followers that misbehave", () => {
  test("one that throws stops nobody, and its error is reported", () => {
    const { lab, device } = start();
    const later = lateErrors();
    const heard: string[] = [];
    lab.followCube(() => {
      throw new Error("synthetic");
    });
    lab.followCube((news) => heard.push(nameOf(news)));
    device.turn("R");
    device.turn("U");
    expect(heard).toEqual(["move", "move"]);
    expect(later).toHaveBeenCalledTimes(2);
    expect(later.mock.calls[0][0]).toThrow("synthetic");
    later.mockRestore();
  });

  test("one can stop itself or another at once, and stopping twice is harmless", () => {
    const { lab, device } = start();
    const heard: string[] = [];
    const first: Following = lab.followCube(() => {
      heard.push("first");
      first.stop();
      second.stop();
    });
    const second = lab.followCube(() => heard.push("second"));
    lab.followCube(() => heard.push("third"));
    device.turn("R");
    device.turn("U");
    first.stop();
    expect(heard).toEqual(["first", "third", "third"]);
  });

  test("one that changes the cube does not mix up the order for the others", () => {
    const { lab, device, actions } = start();
    const heard: string[] = [];
    const first = lab.followCube(() => {
      first.stop();
      actions.startSimulatedCube();
    });
    lab.followCube((news) => heard.push(nameOf(news)));
    device.turn("R");
    expect(heard.slice(0, 4)).toEqual(["move", "replaced", "connecting", "connected"]);
  });

  test("one that joins while others are told is not told what its tracking already has", () => {
    const { lab, device } = start();
    const heard: string[] = [];
    let serial: number | null = null;
    const first = lab.followCube(() => {
      first.stop();
      serial = lab.followCube((news) => heard.push(nameOf(news))).tracking!.serial;
    });
    device.turn("R");
    expect([serial, heard]).toEqual([1, []]);
    device.turn("U");
    expect(heard).toEqual(["move"]);
    // The same if it joins as soon as the state changes.
    const late: string[] = [];
    const unsubscribe = lab.subscribe(() => {
      unsubscribe();
      serial = lab.followCube((news) => late.push(nameOf(news))).tracking!.serial;
    });
    device.turn("F");
    expect([serial, late]).toEqual([3, []]);
  });

  test("the same for a sleep, if it joins as soon as the state shows it", () => {
    const { lab, sleep } = start();
    lab.followCube(() => {});
    const heard: string[] = [];
    const unsubscribe = lab.subscribe(() => {
      unsubscribe();
      expect(lab.followCube((news) => heard.push(nameOf(news))).tracking!.status).toBe("lost");
    });
    sleep();
    expect(heard).not.toContain("slept");
  });

  test("one that changes the cube when it hears of a sleep: the turn that woke the page is not told of the new cube", () => {
    const { lab, device, clock, actions, state } = start();
    const heard: string[] = [];
    lab.followCube((news) => {
      heard.push(nameOf(news));
      if (news.type === "slept") actions.startSimulatedCube();
    });
    clock.stall(PAUSE_MS + 1);
    device.turn("R");
    expect(heard.slice(0, 2)).toEqual(["slept", "replaced"]);
    expect(heard).not.toContain("move");
    expect(state().cube).toMatchObject({ moveCount: 0, lastMove: null });
  });
});

describe("leavePage", () => {
  test("keeps a connected cube as it is, with one timer for its checks and one for the clock", () => {
    const { lab, device, clock, state } = start();
    device.turn("R");
    const { connection, cube: before } = state();
    for (let i = 0; i < 10; i++) lab.leavePage();
    expect(state().connection).toBe(connection);
    expect(state().cube).toBe(before);
    expect([device.connects, device.asks, clock.waiting]).toEqual([1, 1, 2]);
  });

  test("drops a recording and its details, running or stopped", () => {
    for (const stop of [false, true]) {
      const { lab, actions, state, clock } = start();
      actions.editRecording({ label: "synthetic" });
      actions.startRecording();
      if (stop) actions.stopRecording();
      lab.leavePage();
      expect(state().recording).toMatchObject({ status: "none", label: null });
      expect(state().connection.status).toBe("connected");
      clock.advance(REMIND_MS + 1000);
      expect(state().recording.status).toBe("none");
      expect(state().message).toBeNull();
    }
  });

  test("closes a message, which the next page would not understand", () => {
    const { lab, actions, state } = start();
    actions.forgetMac();
    expect(state().message).not.toBeNull();
    lab.leavePage();
    expect(state().message).toBeNull();
    expect(state().connection.status).toBe("connected");
  });

  test("a file still being read does not replace the cube later", async () => {
    const { lab, actions, clock, files, state } = start();
    actions.startRecording();
    clock.advance(ANSWER_MS);
    actions.stopRecording();
    clock.advance(ANSWER_MS);
    actions.exportRecording();
    let read = (_: string) => {};
    const text = new Promise<string>((resolve) => (read = resolve));
    actions.loadReplay(Object.assign(fileOf(files[0].text), { text: () => text }));
    lab.leavePage();
    read(files[0].text);
    await text;
    await new Promise((done) => setTimeout(done, 0));
    expect(state().connection).toMatchObject({ kind: "bluetooth", status: "connected" });
    expect(state().message).toBeNull();
  });

  test("drops a replay, so that another page can connect a cube, and any message", async () => {
    const { lab, actions, clock, files, state, connect } = start();
    actions.startRecording();
    clock.advance(ANSWER_MS);
    actions.stopRecording();
    clock.advance(ANSWER_MS);
    actions.exportRecording();
    actions.loadReplay(fileOf(files[0].text));
    await vi.waitFor(() => expect(state().replay.status).toBe("paused"));
    actions.playReplay();
    actions.forgetMac();
    expect(state().message).not.toBeNull();
    lab.leavePage();
    expect(state()).toMatchObject({ connection: { kind: null, status: "disconnected" }, replay: { status: "none" }, message: null });
    clock.advance(1000);
    expect(clock.waiting).toBe(0);
    connect();
    expect(state().connection).toMatchObject({ kind: "bluetooth", status: "connected" });
  });

  test("cancels an attempt to connect, with or without its prompt", async () => {
    for (const prompt of [false, true]) {
      const { lab, actions, state, cubes } = setUp();
      actions.connect();
      const answer = prompt ? cubes[0].options.requestMac!({ deviceName: null, isRetry: false }) : null;
      if (prompt) await vi.waitFor(() => expect(state().macPrompt).not.toBeNull());
      lab.leavePage();
      expect(state()).toMatchObject({ macPrompt: null, connection: { status: "disconnected", endReason: "cancelled" } });
      expect(await answer).toBeNull();
    }
  });

  test("ends a pause of the checks that was forgotten", () => {
    const { lab, device, clock, state } = start();
    const paused = lab.pauseChecks(() => {});
    device.turn("R", { lose: true });
    clock.advance(30_000);
    expect(state().cube.current!.facelets).not.toBe(device.facelets);
    lab.leavePage();
    clock.advance(ANSWER_MS);
    expect(state().cube.current!.facelets).toBe(device.facelets);
    const { asks } = device;
    paused.request();
    expect(device.asks).toBe(asks);
  });
});

/** The turns of a made-up algorithm for a corner pair, and the pair. */
const [CASE, ALG] = [...madeUpAlgs(cube, "UFR")][5];
const TURNS = turnsOf(ALG);

/** What a practice page does. */
class Practice {
  session!: Session;
  settled: Ended[] = [];
  sessions = 0;
  #following: Following;
  #timer: number | null = null;
  constructor(readonly kit: ReturnType<typeof start>) {
    this.#following = kit.lab.followCube((news) => {
      if (news.type === "event") this.input({ type: "cube", now: this.now, event: news.event, tracking: news.tracking });
      if (news.type === "replaced") this.#begin(null);
    });
    this.#begin(this.#following.tracking);
  }
  get now() {
    return { hostMs: this.kit.clock.now(), wallMs: WALL + this.kit.clock.now() };
  }
  #begin(tracking: Following["tracking"]) {
    this.sessions++;
    const cases = [{ pair: pairOfCase(CASE), algorithmId: null }];
    this.session = createSession({ cube, cases, settings: { ...DEFAULT_SETTINGS, hold: WHITE_GREEN }, random: seededRandom(1), tracking });
    this.input({ type: "start", now: this.now });
  }
  input(input: SessionInput) {
    const { session, outputs } = step(this.session, input);
    this.session = session;
    for (const output of outputs) {
      if (output.type === "settled") this.settled.push(output.attempt);
      if (output.type === "request-facelets") void this.kit.lab.confirmNow();
    }
    const { clock } = this.kit;
    if (this.#timer !== null) clock.clearTimeout(this.#timer);
    const at = nextCallAt(this.session);
    this.#timer = at === null ? null : clock.setTimeout(() => this.input({ type: "tick", now: this.now }), at - clock.now());
  }
  close() {
    this.#following.stop();
    if (this.#timer !== null) this.kit.clock.clearTimeout(this.#timer);
  }
}

function turnAll(kit: ReturnType<typeof start>, device: AnsweringCube, moves: readonly QuarterTurn[]) {
  for (const move of moves) {
    kit.clock.advance(80);
    device.turn(move);
  }
}

test("the real trainer: right attempts, one with a sleep in it, and a new session for a replaced cube", () => {
  const kit = start();
  const practice = new Practice(kit);
  const outcomes = () => practice.settled.map(({ record }) => record.invalidReason ?? record.outcome);
  const attempt = (device: AnsweringCube) => {
    turnAll(kit, device, TURNS);
    kit.clock.advance(2000);
  };
  attempt(kit.device);
  attempt(kit.device);
  expect(outcomes()).toEqual(["correct", "correct"]);
  turnAll(kit, kit.device, TURNS.slice(0, 3));
  kit.sleep(() => kit.device.turn(TURNS[3], { lose: true }));
  kit.clock.advance(1000);
  expect(outcomes()).toEqual(["correct", "correct", "moves-missing"]);
  attempt(kit.device);
  expect(outcomes().at(-1)).toBe("correct");
  expect(practice.sessions).toBe(1);

  turnAll(kit, kit.device, TURNS.slice(0, 3));
  const other = kit.replace();
  expect(practice.sessions).toBeGreaterThan(1);
  const count = practice.settled.length;
  attempt(other);
  expect(outcomes().slice(count)).toEqual(["correct"]);
  expect([kit.device, other].map(({ mostOpen }) => mostOpen)).toEqual([1, 1]);

  practice.close();
  // The regular check, and the beat that notices a sleep.
  expect(kit.clock.waiting).toBe(2);
});

/** What a page for adding an algorithm does. */
class Adding {
  taking: Taking;
  #following: Following;
  /** `ours` sends our requests. `ears` hears of every request, because ours is another pause's. */
  #pauses: { ours: PausedChecks; ears: PausedChecks } | null = null;
  #timer: number | null = null;
  constructor(readonly kit: ReturnType<typeof start>) {
    this.#following = kit.lab.followCube((news) => {
      const nowMs = kit.clock.now();
      if (news.type === "event") this.input({ type: "cube", nowMs, event: news.event, tracking: news.tracking });
      if (news.type === "slept") this.input({ type: "slept", nowMs, tracking: news.tracking });
      if (news.type === "replaced") {
        this.input({ type: "cancel", nowMs });
        this.taking = createTaking({ tracking: null });
      }
    });
    this.taking = createTaking({ tracking: this.#following.tracking, connected: hasLiveCube(kit.state()) });
  }
  get view() {
    return viewOf(this.taking);
  }
  start(type: "start" | "again" = "start") {
    let openRequests: number | null = null;
    if (!this.#pauses) {
      openRequests = 0;
      let counting = true;
      const ours = this.kit.lab.pauseChecks(() => {});
      const ears = this.kit.lab.pauseChecks(() => {
        if (counting) openRequests!++;
        else this.input({ type: "request-sent", nowMs: this.kit.clock.now() });
      });
      counting = false;
      this.#pauses = { ours, ears };
    }
    this.input({ type, nowMs: this.kit.clock.now(), hold: WHITE_GREEN, openRequests, discard: true });
  }
  input(input: TakingInput) {
    const { taking, outputs } = stepTaking(this.taking, input);
    this.taking = taking;
    for (const _ of outputs) this.#pauses?.ours.request();
    if (this.#pauses && !["starting", "doing", "finishing"].includes(this.taking.phase)) {
      const { ours, ears } = this.#pauses;
      this.#pauses = null;
      ears.resume();
      ours.resume();
    }
    const { clock } = this.kit;
    if (this.#timer !== null) clock.clearTimeout(this.#timer);
    const at = nextTakingAt(this.taking);
    this.#timer = at === null ? null : clock.setTimeout(() => this.input({ type: "tick", nowMs: clock.now() }), at - clock.now());
  }
  close() {
    this.input({ type: "cancel", nowMs: this.kit.clock.now() });
    this.#following.stop();
  }
}

describe("the real taking.ts", () => {
  const take = (kit: ReturnType<typeof start>, adding: Adding, device: AnsweringCube) => {
    adding.start(adding.taking.phase === "off" ? "start" : "again");
    kit.clock.advance(1000);
    expect(adding.view.phase).toBe("doing");
    turnAll(kit, device, TURNS);
    adding.input({ type: "done", nowMs: kit.clock.now() });
    kit.clock.advance(1000);
    expect(adding.view.phase).toBe("taken");
    expect(adding.view.take!.moves.map(({ move }) => move)).toEqual(TURNS);
  };

  test("takes down exactly the turns that were made", () => {
    const kit = start();
    const adding = new Adding(kit);
    take(kit, adding, kit.device);
    take(kit, adding, kit.device);
    expect(kit.device.mostOpen).toBe(1);
  });

  /** Brings an attempt to the phase. */
  const reach = {
    starting: (_: ReturnType<typeof start>, adding: Adding) => adding.start(),
    doing: (kit: ReturnType<typeof start>, adding: Adding) => {
      adding.start();
      kit.clock.advance(1000);
      turnAll(kit, kit.device, TURNS.slice(0, 3));
    },
    finishing: (kit: ReturnType<typeof start>, adding: Adding) => {
      reach.doing(kit, adding);
      adding.input({ type: "done", nowMs: kit.clock.now() });
    },
  };
  const phases = ["starting", "doing", "finishing"] as const;

  test.each(phases)("a sleep while %s ends the attempt at once, the checks go on, and the next one works", (phase) => {
    const kit = start();
    const adding = new Adding(kit);
    reach[phase](kit, adding);
    expect(adding.view.phase).toBe(phase);
    kit.sleep(() => kit.device.turn("D", { lose: true }));
    expect(adding.view.failure?.reason).toBe("asleep");
    kit.clock.advance(1000);
    expect(kit.state().cube).toMatchObject({ sync: "synced", current: { facelets: kit.device.facelets } });
    take(kit, adding, kit.device);
  });

  test.each(phases)("a cube replaced while %s ends the attempt at once, and the next one works on the new cube", (phase) => {
    const kit = start();
    const adding = new Adding(kit);
    reach[phase](kit, adding);
    const other = kit.replace();
    expect(adding.view).toMatchObject({ phase: "off", failure: null });
    kit.clock.advance(1000);
    take(kit, adding, other);
    adding.close();
    kit.clock.advance(1000);
    expect(kit.clock.waiting).toBe(2);
  });
});
