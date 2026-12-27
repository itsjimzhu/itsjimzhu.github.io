/**
 * The Lab's controller: joins the devices, the tracker, the recorder and replays, and
 * gives the screens one `LabState`. src/app/types.ts says how it must behave.
 *
 * It never claims more than its parts know. The tracker alone decides what the state is
 * and whether it is in sync. This file only asks the cube for snapshots, and tells the
 * tracker when the page was asleep.
 *
 * Every request for a snapshot goes through `#send`, so there is never more than one on
 * its way: an answer does not say which request it belongs to. Other parts of the app ask
 * with `confirmNow`, or pause the automatic requests with `pauseChecks` and send their own.
 *
 * There is one for the whole app, and the cube stays connected from page to page. Pages that
 * need more than `LabState` follow the cube with `followCube`.
 */
import { readCapture, writeCapture } from "../capture/file";
import { captureState, Recorder } from "../capture/recorder";
import { CaptureReplay } from "../capture/replay";
import type { CaptureCubeState, CaptureDetails, CaptureFile, ReplaySpeed } from "../capture/types";
import type { QuarterTurn } from "../cube/moves";
import { toFacelets, type KPuzzle } from "../cube/state";
import { callSafely } from "../device/delivery";
import { SimulatedCube, type Clock, type SimulatedCubeOptions } from "../device/simulated";
import { afterPause, startTracking, track, type Tracking } from "../device/tracker";
import type { CubeDevice, DeviceEvent, DeviceKind, MacRequest } from "../device/types";
import { normaliseMac, type MacStore } from "./macStore";
import {
  EVENT_LOG_LIMIT,
  GYRO_LOG_LIMIT,
  STATE_REQUEST_TIMEOUT_MS,
  type LabActions,
  type LabController,
  type LabCube,
  type LabMessage,
  type LabRecording,
  type LabState,
} from "./types";

/** Everything from outside, so that tests can replace it. */
export interface LabOptions {
  cube: KPuzzle;
  clock: Clock;
  wallClock: () => Date;
  app: CaptureFile["app"];
  bluetoothSupported: boolean;
  createBluetoothCube: () => CubeDevice;
  simulated?: Pick<SimulatedCubeOptions, "batteryPercent" | "gyro">;
  mac: MacStore;
  /** Throws if the file cannot be handed to the browser. */
  saveFile: (name: string, text: string) => void;
  /** Calls back at the next animation frame. Returns a function that cancels it. */
  nextFrame: (callback: () => void) => () => void;
}

/** After this long asleep or hidden, moves may have been lost without a trace. */
export const PAUSE_MS = 5000;
/** How often the recording's length is updated, and a pause looked for. */
const BEAT_MS = 500;
/** Suggests saving each time a recording gets this much longer. */
export const REMIND_MS = 10 * 60_000;
/** An hour with gyro is about 50 MB. Much larger ones could make a phone run out of memory. */
export const MAX_FILE_BYTES = 64_000_000;

/**
 * Pace of the snapshots asked for while not in sync. Missing moves often turn up by
 * themselves within the first wait. The tracker can need 4 snapshots, so slow down only
 * well after that. A cube that does not answer is asked slowly too.
 */
const FIRST_ASK_MS = 500;
const ASK_MS = 1000;
const SLOW_ASK_MS = 5000;
const QUICK_ASKS = 8;

/**
 * Pace of the checks while in sync, because a lost turn shows only in the next event. The
 * Gen3 and Gen4 drivers look for lost turns only if the last one is over 500 ms old.
 */
export const CHECK_AFTER_TURN_MS = 1000;
export const CHECK_MS = 5000;
/** How long the start and end of a recording wait to be confirmed by the cube. */
export const CONFIRM_MS = 1000;
/** An answer later than this is not expected any more. As `forgetMs` for adding algorithms. */
const FORGET_MS = 10_000;

const NO_CUBE: LabCube = {
  current: null,
  lastReport: null,
  lastReportMatched: null,
  sync: "unknown",
  syncReason: null,
  missedMoves: null,
  discontinuities: 0,
  request: "idle",
  lastMove: null,
  moveCount: 0,
};
const NO_DETAILS: CaptureDetails = { label: null, expectedAlgorithm: null, notes: null };
const NO_RECORDING: LabRecording = {
  ...NO_DETAILS,
  status: "none",
  eventCount: 0,
  durationMs: 0,
  startState: null,
  endState: null,
  startChecked: null,
  endChecked: null,
  discontinuities: 0,
  exported: false,
  fileSeen: false,
};
const NOTHING: Omit<LabState, "bluetoothSupported" | "macRemembered"> = {
  connection: { kind: null, status: "disconnected", progress: null, deviceName: null, info: null, endReason: null },
  macPrompt: null,
  cube: NO_CUBE,
  batteryPercent: null,
  gyro: null,
  log: { events: [], gyro: [] },
  recording: NO_RECORDING,
  replay: {
    ...NO_DETAILS,
    status: "none",
    fileName: null,
    speed: 1,
    position: 0,
    eventCount: 0,
    positionMs: 0,
    durationMs: 0,
  },
  message: null,
};
/** What belongs to one device object, and goes when another replaces it. */
const NO_SESSION = {
  connection: NOTHING.connection,
  macPrompt: null,
  cube: NO_CUBE,
  batteryPercent: null,
  gyro: null,
  log: NOTHING.log,
  replay: NOTHING.replay,
};

/** One device object, with its one tracker. */
interface Session {
  readonly kind: DeviceKind;
  readonly device: CubeDevice;
  tracking: Tracking;
  stopListening: () => void;
  /** Snapshots asked for since it was last in sync. */
  asks: number;
  /** Host times of the last request, and of the last snapshot, whoever asked for it. */
  askedAt: number;
  snapshotAt: number;
  /** Host time of the last turn. Null once a snapshot came `CHECK_AFTER_TURN_MS` after it. */
  movedAt: number | null;
  /** Bad-data messages shown since connecting. A cube can send bad data many times a second. */
  readonly complaints: Set<string>;
}

/** A request for a snapshot that is on its way. */
interface Request {
  readonly id: number;
  /** The one before it was not answered. */
  readonly retry: boolean;
  /** Whether `cube.request` shows it. Checks while in sync are not shown. */
  shown: boolean;
  byUser: boolean;
}

/** A state that the cube sent after it was asked for. */
export interface Confirmation {
  /** The tracking right after that snapshot, for `movesBetween`. */
  readonly tracking: Tracking;
  /** True if `tracking` is in sync on exactly the state that the cube sent. */
  readonly confirmed: boolean;
}

/** What `pauseChecks` gives. */
export interface PausedChecks {
  /**
   * Sends one request, without repeating it if it is not answered. If another is on its way,
   * it follows once that is answered or 3 seconds old, and asking again before then adds
   * nothing. So there are never more requests than calls. Does nothing if no cube can be
   * asked, or once resumed.
   */
  request(): void;
  /** Lets the checks go on. Calling it again does nothing. */
  resume(): void;
}

interface Pause {
  /** Called just before each request that is not its own. */
  readonly onOtherRequest: () => void;
  /** It asked while another request was on its way. */
  wanted: boolean;
}

/** Someone waiting for the answer to a request of their own, or a later one. */
interface Asker {
  /** The first request sent after they asked. */
  readonly from: number;
  readonly settle: (answer: Confirmation | null) => void;
}

/** What `followCube` tells. Live cubes only, and no gyro samples. */
export type CubeNews =
  /** `tracking` is what `track` gave for this event. */
  | { readonly type: "event"; readonly event: DeviceEvent; readonly tracking: Tracking }
  /** The page was asleep, so turns may be lost. `tracking` is what `afterPause` gave. */
  | { readonly type: "slept"; readonly tracking: Tracking }
  /**
   * That device object is gone, and nothing more comes from it, not even "disconnected".
   * Give up what was going on and start afresh, with null as the tracking. What follows is
   * about another one.
   */
  | { readonly type: "replaced" };

export interface Following {
  /** The tracking now, which every later news builds on. Null if there is no live cube. */
  readonly tracking: Tracking | null;
  /** Nothing is told after this, not even what is waiting to be told. */
  stop(): void;
}

interface Follower {
  readonly listener: (news: CubeNews) => void;
}

interface OpenReplay {
  capture: CaptureFile;
  fileName: string;
  device: CaptureReplay;
}

/** What a message is about, so that it can go once that no longer applies. */
type Topic = "connection" | "address" | "request" | "recording" | "replay";

/** True if closing the page now would, or might, lose a recording. */
export function hasUnsavedRecording({ recording }: LabState): boolean {
  const { status, exported, fileSeen } = recording;
  return status === "recording" || (status === "stopped" && !(exported && fileSeen));
}

/** Whether a live cube is connected. In a replay `status` is the recorded cube's. */
export function hasLiveCube({ connection }: LabState): boolean {
  return connection.kind !== "replay" && connection.status === "connected";
}

/** One timer at a time. */
class Timer {
  #clock: Clock;
  #id: number | null = null;
  constructor(clock: Clock) {
    this.#clock = clock;
  }
  get running(): boolean {
    return this.#id !== null;
  }
  start(delayMs: number, callback: () => void): void {
    this.stop();
    this.#id = this.#clock.setTimeout(() => {
      this.#id = null;
      callback();
    }, delayMs);
  }
  stop(): void {
    if (this.#id !== null) this.#clock.clearTimeout(this.#id);
    this.#id = null;
  }
}

/** A moment on both clocks. `performance.now()` can stand still while a phone sleeps. */
interface Moment {
  host: number;
  wall: number;
}

/** Create it once `loadCube()` has finished: `connect()` must run inside the click. */
export class SmartCubeLab implements LabController {
  readonly actions: LabActions;
  #options: LabOptions;
  #state: LabState;
  #listeners = new Set<{ listener: () => void }>();
  #cancelFrame: (() => void) | null = null;
  #nextMessage = 1;
  #topic: Topic | null = null;

  #session: Session | null = null;
  #answerPrompt: ((mac: string | null) => void) | null = null;
  /** The address given to the current attempt. Forgetting it clears it. */
  #givenMac: string | null = null;

  #askTimer: Timer;
  /** The ask timer is set to the pace of being out of sync. */
  #recovering = false;
  #answerTimer: Timer;
  /** How many requests were sent, which is also the id of the last one. */
  #asked = 0;
  #request: Request | null = null;
  #askers: Asker[] = [];
  #pauses = new Set<Pause>();
  #followers = new Set<Follower>();
  /** Still to be told, oldest first, each with who followed when it happened. */
  #news: { news: CubeNews; to: readonly Follower[] }[] = [];
  #telling = false;
  /** When each request without an answer so far was sent, oldest first. */
  #open: number[] = [];

  #recorder: Recorder | null = null;
  #startTimer: Timer;
  #endTimer: Timer;
  /** When Stop was tapped, while the end still waits for the cube's answer. */
  #endingAt: number | null = null;
  /** `discontinuities` when the recording started. */
  #breaksBefore = 0;
  #reminders = 0;

  #replay: OpenReplay | null = null;
  /** The file being read. Another choice of cube clears it, and the file is then ignored. */
  #loading: object | null = null;

  /** Runs while a cube is connected or a recording runs. */
  #beatTimer: Timer;
  #beating = false;
  #lastBeat: Moment;
  #hiddenAt: Moment | null = null;
  /** The page was asleep, and tracking has not been told yet. */
  #slept = false;

  constructor(options: LabOptions) {
    const { bluetoothSupported, mac, clock } = options;
    this.#options = options;
    this.#state = { ...NOTHING, bluetoothSupported, macRemembered: mac.get() !== null };
    this.#askTimer = new Timer(clock);
    this.#answerTimer = new Timer(clock);
    this.#startTimer = new Timer(clock);
    this.#endTimer = new Timer(clock);
    this.#beatTimer = new Timer(clock);
    this.#lastBeat = this.#now();
    /** Any sign of life can be the first after a sleep, so look before acting on it. */
    const action =
      <Args extends unknown[]>(act: (...args: Args) => void) =>
      (...args: Args) => {
        this.#noticePause();
        act(...args);
      };
    this.actions = {
      connect: action(() => this.#connect()),
      disconnect: action(() => this.#disconnect()),
      requestState: action(() => this.#requestState()),
      submitMac: action((mac) => this.#submitMac(mac)),
      cancelMac: action(() => this.#closePrompt(null)),
      forgetMac: action(() => this.#forgetMac()),
      startSimulatedCube: action(() => this.#startSimulatedCube()),
      turnSimulatedCube: action((move) => this.#turn(move)),
      startRecording: action(() => this.#startRecording()),
      stopRecording: action(() => this.#stopRecording()),
      editRecording: action((details) => this.#editRecording(details)),
      exportRecording: action(() => this.#exportRecording()),
      confirmFile: action(() => this.#confirmFile()),
      discardRecording: action(() => this.#discardRecording()),
      loadReplay: action((file) => void this.#loadReplay(file)),
      playReplay: action(() => this.#playReplay()),
      pauseReplay: action(() => this.#replay?.device.pause()),
      restartReplay: action(() => this.#restartReplay()),
      setReplaySpeed: action((speed) => this.#replay?.device.setSpeed(speed)),
      dismissMessage: action(() => this.#clearMessage()),
    };
  }

  // Arrow functions, because React calls them on their own.
  getState = (): LabState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    const entry = { listener };
    this.#listeners.add(entry);
    return () => void this.#listeners.delete(entry);
  };

  rememberedMac = (): string | null => this.#options.mac.get();

  /**
   * Asks the cube for its state now, for code that must be sure of it: at the start of an
   * attempt, when its target is reached, or before saving an algorithm.
   *
   * It sends a request after this call, or once one that is on its way is dealt with, and takes
   * the next state from the cube as the answer. That can be an older state, which the cube sent
   * by itself just before or for a request over 3 seconds ago: then `confirmed` is about that one.
   * Null if there is no answer: no cube that can be asked, two requests unanswered for 3 seconds
   * each, the cube lost or replaced, or the page asleep meanwhile. A null can take about 9
   * seconds, because a request from before the call may have to run out first.
   * It never rejects. `cube.request` does not show it while in sync.
   *
   * Pass the `tracking` of two answers to `movesBetween` to get the moves done between them.
   */
  confirmNow = (): Promise<Confirmation | null> =>
    new Promise((resolve) => {
      this.#noticePause();
      this.#confirm(resolve);
    });

  /**
   * Stops every request that the controller makes by itself, in sync or not, until `resume`.
   * For adding an algorithm, which counts requests to know which answer is new enough.
   *
   * Requests that someone asks for still go out: Check cube, `confirmNow`, and the start and
   * end of a recording. `onOtherRequest` hears of each just before it is sent, and at once
   * of each earlier one that may still be answered. It must not call the controller.
   *
   * Always resume, also when the attempt fails: until then a lost turn, a reconnection or a
   * sleep of the page is not followed by a request.
   */
  pauseChecks = (onOtherRequest: () => void): PausedChecks => {
    this.#noticePause();
    const pause: Pause = { onOtherRequest, wanted: false };
    this.#pauses.add(pause);
    this.#askTimer.stop();
    const now = this.#options.clock.now();
    for (const sentAt of this.#open) if (now - sentAt < FORGET_MS) callSafely(onOtherRequest);
    return {
      request: () => {
        this.#noticePause();
        if (!this.#pauses.has(pause) || !this.#canAsk()) return;
        if (this.#request) pause.wanted = true;
        else this.#send({ by: pause });
      },
      resume: () => {
        if (this.#pauses.delete(pause)) this.#keepAsking();
      },
    };
  };

  /**
   * Tells of everything that happens to a live cube, in order, until `stop`. For the trainer
   * and for adding an algorithm, which need each event with its tracking.
   *
   * An event is told once `getState()` shows it and the regular checks have dealt with it, and
   * a sleep before the cube is asked again. So the listener may call anything here. What that
   * causes is told after everyone has heard the current news. An error in a listener is
   * reported as uncaught, and stops nobody.
   *
   * A replay is not told of, because its events are not happening now. Neither is a sleep
   * while no cube is connected: "connected" follows that anyway, with nothing in sync.
   */
  followCube = (listener: (news: CubeNews) => void): Following => {
    this.#noticePause();
    const follower: Follower = { listener };
    this.#followers.add(follower);
    const session = this.#session;
    return {
      tracking: session && session.kind !== "replay" ? session.tracking : null,
      stop: () => void this.#followers.delete(follower),
    };
  };

  /**
   * Call this when the user leaves a page of the app. A connected Bluetooth cube stays as it
   * is. Everything else that belongs to the page goes:
   * - The recording and its details, so ask first if it is not saved.
   * - A replay, which is no cube, and would keep another page from connecting one.
   * - The simulated cube, which can only be turned in the Lab. Elsewhere it would pass for
   *   the real one, and nothing the user turns would arrive.
   * - An attempt to connect, because the next page may not show its prompt or its failure.
   * - A pause of the checks that the page forgot to end: a lost turn would never be noticed.
   */
  leavePage(): void {
    this.#noticePause();
    // Or a file still being read would replace the cube later.
    this.#loading = null;
    this.#discardRecording();
    this.#pauses.clear();
    const { kind, status } = this.#state.connection;
    if (kind === "replay" || kind === "simulated") this.#letGo();
    else if (status === "connecting") this.#disconnect();
    this.#clearMessage();
    this.#keepAsking();
  }

  /** Call this whenever the page is hidden or shown. */
  setHidden(hidden: boolean): void {
    if (hidden === (this.#hiddenAt !== null)) return;
    if (hidden) {
      this.#noticePause();
      this.#hiddenAt = this.#now();
    } else {
      if (this.#since(this.#hiddenAt!) > PAUSE_MS) this.#slept = true;
      this.#hiddenAt = null;
      this.#noticePause();
    }
    this.#keepAsking();
  }

  /** Disconnects and stops everything. An unsaved recording is lost, so ask first. */
  close(): void {
    this.#dropRecorder();
    this.#pauses.clear();
    this.#leaveSession();
    this.#beatTimer.stop();
    this.#beating = false;
    this.#set({ ...NO_SESSION, recording: NOTHING.recording, message: null });
    this.#tellNews();
  }

  // State

  /**
   * Parts that did not really change stay the same objects. `calm` changes come many times
   * a second, so listeners hear of them together, at the next frame. They hear of all others
   * at once: the screens note every disagreement, even one that is over by the next frame.
   */
  #set(changes: Partial<LabState>, calm = false): void {
    const old = this.#state;
    const next = { ...old };
    for (const key of Object.keys(changes) as (keyof LabState)[]) {
      if (!sameItems(old[key], changes[key])) Object.assign(next, { [key]: changes[key] });
    }
    if (sameItems(old, next)) return;
    this.#state = next;
    if (calm) this.#cancelFrame ??= this.#options.nextFrame(() => this.#notify());
    else this.#notify();
  }

  #notify(): void {
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    for (const entry of [...this.#listeners]) if (this.#listeners.has(entry)) callSafely(entry.listener);
  }

  #setCube(changes: Partial<LabCube>): void {
    this.#set({ cube: { ...this.#state.cube, ...changes } });
  }

  #setRecording(changes: Partial<LabRecording>): void {
    this.#set({ recording: { ...this.#state.recording, ...changes } });
  }

  #say(topic: Topic, kind: LabMessage["kind"], text: string): void {
    this.#topic = topic;
    this.#set({ message: { id: this.#nextMessage++, kind, text } });
  }

  /** Clears the message if it is about one of these, or whatever it is about. */
  #clearMessage(...topics: Topic[]): void {
    if (topics.length === 0 || topics.includes(this.#topic!)) this.#set({ message: null });
  }

  // Followers

  /** `to` is who followed before it happened. Anyone later knows of it from their `tracking`. */
  #addNews(news: CubeNews, to: readonly Follower[] = [...this.#followers]): void {
    if (to.length > 0) this.#news.push({ news, to });
  }

  /** If a listener causes more, that waits its turn, so that all hear the same order. */
  #tellNews(): void {
    if (this.#telling) return;
    this.#telling = true;
    for (let next = this.#news.shift(); next; next = this.#news.shift()) {
      for (const follower of next.to) if (this.#followers.has(follower)) callSafely(follower.listener, next.news);
    }
    this.#telling = false;
  }

  // Devices

  /** Replaces the current device. A running recording stops, and is kept. */
  #use(kind: DeviceKind, device: CubeDevice, changes: Partial<LabState> = {}, capture?: CaptureFile): Session {
    this.#stopRecording();
    this.#finishRecording(null);
    this.#leaveSession();
    const session: Session = {
      kind,
      device,
      tracking: startTracking(this.#options.cube, capture),
      stopListening: () => {},
      asks: 0,
      askedAt: 0,
      snapshotAt: 0,
      movedAt: null,
      complaints: new Set(),
    };
    session.stopListening = device.subscribe((event) => this.#receive(session, event));
    this.#session = session;
    this.#clearMessage("connection", "address", "request", "replay");
    this.#set({
      ...NO_SESSION,
      connection: { ...NOTHING.connection, kind },
      cube: { ...NOTHING.cube, ...trackedCube(session.tracking, NOTHING.cube) },
      ...changes,
    });
    this.#tellNews();
    return session;
  }

  /** Lets go of the device. The state still shows it, so replace that too, and then `#tellNews`. */
  #leaveSession(): void {
    const session = this.#session;
    this.#session = null;
    if (session && session.kind !== "replay") this.#addNews({ type: "replaced" });
    this.#replay = null;
    this.#loading = null;
    this.#stopAsking();
    this.#open = [];
    session?.stopListening();
    void session?.device.disconnect();
    this.#answerPrompt?.(null);
    this.#answerPrompt = null;
  }

  #receive(session: Session, event: DeviceEvent): void {
    // Before looking for a pause, which asks anew: this cannot be the answer to that.
    const asked = this.#request;
    this.#noticePause();
    // Whoever heard of the pause may have changed the cube.
    if (session !== this.#session) return;
    const old = this.#state;
    const live = session.kind !== "replay";
    const followers = [...this.#followers];
    // Stop was tapped before this, so it is not part of the recording.
    if (event.type === "connection") this.#finishRecording(null);
    const tracking = (session.tracking = track(session.tracking, event));
    const changes: Partial<LabState> = {};
    const cube = { ...old.cube };

    switch (event.type) {
      case "connection": {
        const { status, info, reason: endReason } = event;
        const progress = status === "connecting" ? old.connection.progress : null;
        changes.connection = { ...old.connection, status, info, endReason, progress, deviceName: live ? session.device.name : null };
        if (status === "connected") Object.assign(cube, { moveCount: 0, lastMove: null });
        if (status !== "connected") Object.assign(changes, { batteryPercent: null, gyro: null });
        if (status === "disconnected") {
          Object.assign(cube, { request: "idle" });
          changes.macPrompt = null;
        }
        break;
      }
      case "info":
        // Cubes repeat it, and an equal one must not count as a change.
        if (JSON.stringify(event.info) !== JSON.stringify(old.connection.info)) {
          changes.connection = { ...old.connection, info: event.info };
        }
        break;
      case "move":
        cube.lastMove = event;
        cube.moveCount += 1;
        break;
      case "facelets":
        cube.lastReport = event;
        if (event.source === "device" && asked === this.#request) cube.request = "idle";
        break;
      case "battery":
        changes.batteryPercent = event.percent;
        break;
      case "gyro":
        changes.gyro = event;
        break;
    }

    if (event.type !== "gyro") changes.cube = { ...cube, ...trackedCube(session.tracking, cube) };
    // A check that found nothing new is no news. It would fill the log.
    const routine =
      event.type === "facelets" && this.#request?.shown === false && tracking.status === "synced" && tracking.snapshotMatched === true;
    if (event.type === "gyro") changes.log = { ...old.log, gyro: append(old.log.gyro, event, GYRO_LOG_LIMIT) };
    else if (!routine) changes.log = { ...old.log, events: append(old.log.events, event, EVENT_LOG_LIMIT) };
    if (old.recording.status === "recording" || this.#endingAt !== null) {
      this.#recorder!.add(event);
      changes.recording = { ...old.recording, ...this.#recorded() };
    }
    this.#set(changes, event.type === "gyro");
    if (!live) return;
    this.#follow(session, event, tracking, asked);
    if (event.type === "gyro" || session !== this.#session) return;
    this.#addNews({ type: "event", event, tracking }, followers);
    this.#tellNews();
  }

  /** What a live cube's event leads to, once the state shows it. */
  #follow(session: Session, event: DeviceEvent, tracking: Tracking, asked: Request | null): void {
    // A listener may have changed the cube just now.
    if (session !== this.#session) return;
    const now = this.#options.clock.now();
    if (event.type === "connection") {
      this.#stopAsking();
      this.#open = [];
      if (event.status === "connecting") {
        session.complaints.clear();
        this.#clearMessage("connection", "request", "replay");
      }
      if (event.status === "disconnected") {
        this.#answerPrompt?.(null);
        this.#answerPrompt = null;
        this.#clearMessage("address", "request");
      }
      if (event.status === "connected") {
        this.#clearMessage("connection");
        this.#startBeating();
        session.asks = 0;
        session.snapshotAt = now;
        session.movedAt = null;
        if (this.#canAsk() && this.#pauses.size === 0) this.#send();
        void session.device.send("requestInfo");
        void session.device.send("requestBattery");
      }
    } else if (event.type === "facelets" && event.source === "device") {
      session.snapshotAt = now;
      this.#open.shift();
      // An earlier one can miss a turn that follows it, and the driver does not act on it.
      if (session.movedAt !== null && now - session.movedAt >= CHECK_AFTER_TURN_MS) session.movedAt = null;
      this.#clearMessage("request");
      if (asked && asked === this.#request) {
        this.#request = null;
        this.#answerTimer.stop();
        const confirmed = tracking.status === "synced" && toFacelets(tracking.state!) === event.facelets;
        this.#settle(asked.id, { tracking, confirmed });
      }
    } else if (event.type === "move") {
      session.movedAt = now;
    } else if (event.type === "error") {
      if (event.code === "connection-failed") this.#say("connection", "problem", withHint(event.message));
      if (event.code === "unexpected-data" && !session.complaints.has(event.message)) {
        session.complaints.add(event.message);
        this.#say("connection", "problem", event.message);
      }
    }
    if (event.type !== "gyro") this.#keepAsking();
  }

  #connect(): void {
    const { status, kind } = this.#state.connection;
    if (kind === "replay" || status !== "disconnected") return;
    this.#loading = null;
    // The same object each time, so that a recording can go on after a reconnection.
    const session = kind === "bluetooth" ? this.#session! : this.#use("bluetooth", this.#options.createBluetoothCube());
    this.#givenMac = null;
    const requestMac = async (request: MacRequest) => (this.#givenMac = await this.#findMac(session, request));
    const onProgress = (progress: string) => {
      if (session === this.#session) this.#set({ connection: { ...this.#state.connection, progress } });
    };
    session.device.connect({ requestMac, onProgress }).then(
      () => this.#givenMac && this.#rememberMac(this.#givenMac),
      () => {}, // Its events have told the story.
    );
  }

  #disconnect(): void {
    this.#loading = null;
    if (this.#state.connection.kind !== "replay") return void this.#session?.device.disconnect();
    this.#letGo();
  }

  /** As if there had never been a cube. */
  #letGo(): void {
    this.#leaveSession();
    this.#clearMessage("replay", "connection");
    this.#set(NO_SESSION);
    this.#tellNews();
  }

  #startSimulatedCube(): void {
    const { cube, clock, simulated } = this.#options;
    void this.#use("simulated", new SimulatedCube({ cube, clock, ...simulated })).device.connect();
  }

  #turn(move: QuarterTurn): void {
    const device = this.#session?.device;
    if (device instanceof SimulatedCube && device.status === "connected") device.turn(move);
  }

  // The cube's address

  async #findMac(session: Session, { deviceName, isRetry }: MacRequest): Promise<string | null> {
    if (session !== this.#session) return null;
    const known = this.#options.mac.get();
    if (known && !isRetry) return known;
    return new Promise((resolve) => {
      this.#answerPrompt = resolve;
      this.#set({ macPrompt: { deviceName, isRetry } });
    });
  }

  #submitMac(text: string): void {
    if (!this.#answerPrompt) return;
    const mac = normaliseMac(text);
    if (mac) return this.#closePrompt(mac);
    // Never repeat what was typed: messages must not hold an address, not even part of one.
    this.#say("address", "problem", "That is not a MAC address. It has six pairs of digits or letters A to F, such as AA:BB:CC:DD:EE:FF.");
  }

  #closePrompt(mac: string | null): void {
    const answer = this.#answerPrompt;
    if (!answer) return;
    this.#answerPrompt = null;
    this.#clearMessage("address");
    this.#set({ macPrompt: null });
    answer(mac);
  }

  /** Only once a connection has worked with it. */
  #rememberMac(mac: string): void {
    const saved = this.#options.mac.set(mac);
    this.#set({ macRemembered: true });
    if (saved) return;
    this.#say("connection", "info", "This browser did not let the app save the cube's address. You will be asked for it again after closing the page.");
  }

  #forgetMac(): void {
    const { mac } = this.#options;
    mac.forget();
    // Or connecting would save it again.
    this.#givenMac = null;
    const macRemembered = mac.get() !== null;
    this.#set({ macRemembered });
    if (!macRemembered) {
      this.#say("connection", "info", "The cube's address is forgotten. You will be asked for it when you next connect.");
    } else {
      this.#say("connection", "problem", "This browser did not let the app remove the address. Clear this site's data in the browser's settings.");
    }
  }

  // Asking the cube for its state

  /** Whether a live cube is connected that can be asked. */
  #canAsk(): boolean {
    return hasLiveCube(this.#state) && this.#state.connection.info!.capabilities.commands.requestFacelets;
  }

  /** Joins a check that is on its way: its answer is as good as another one's. */
  #requestState(): void {
    if (!this.#canAsk()) return;
    if (!this.#request) return this.#send({ byUser: true });
    Object.assign(this.#request, { shown: true, byUser: true });
    this.#setCube({ request: "waiting" });
  }

  /** `settle` is called once, perhaps at once, with an answer to a request sent from now on. */
  #confirm(settle: Asker["settle"]): void {
    if (!this.#canAsk()) return settle(null);
    this.#askers.push({ from: this.#asked + 1, settle });
    if (!this.#request) this.#send();
  }

  /** Tells everyone whose own request this was, or an earlier one. */
  #settle(id: number, answer: Confirmation | null): void {
    const theirs = this.#askers.filter(({ from }) => from <= id);
    this.#askers = this.#askers.filter(({ from }) => from > id);
    for (const { settle } of theirs) settle(answer);
  }

  /** The only place that asks. Never call it while a request is on its way. */
  #send({ byUser = false, retry = false, by }: { byUser?: boolean; retry?: boolean; by?: Pause } = {}): void {
    const session = this.#session!;
    const shown = byUser || session.tracking.status !== "synced";
    const request: Request = { id: ++this.#asked, retry, shown, byUser };
    this.#request = request;
    session.asks += 1;
    session.askedAt = this.#options.clock.now();
    this.#open = [...this.#open.filter((sentAt) => session.askedAt - sentAt < FORGET_MS), session.askedAt];
    this.#askTimer.stop();
    if (by) by.wanted = false;
    for (const pause of this.#pauses) if (pause !== by) callSafely(pause.onOtherRequest);
    if (shown) {
      this.#clearMessage("request");
      // Before sending, because the simulated cube answers at once.
      this.#setCube({ request: "waiting" });
    }
    this.#answerTimer.start(STATE_REQUEST_TIMEOUT_MS, () => this.#noAnswer(request));
    void session.device.send("requestFacelets").then((result) => {
      // If it was not shown, running out of time deals with it.
      if (result.status === "sent" || request !== this.#request || !request.shown) return;
      this.#request = null;
      this.#answerTimer.stop();
      this.#setCube({ request: "idle" });
      if (request.byUser) this.#say("request", "problem", "The app could not ask the cube for its state. Tap Check cube to try again.");
      this.#settle(request.id, null);
      this.#keepAsking();
    });
  }

  /** One lost answer proves little, so a check that nobody sees is repeated once first. */
  #noAnswer(request: Request): void {
    this.#request = null;
    const unseen = !request.shown && this.#state.cube.request !== "unanswered";
    if (!unseen || (request.retry && !this.#hiddenAt)) this.#setCube({ request: "unanswered" });
    if (!request.retry && !this.#hiddenAt && ((unseen && this.#pauses.size === 0) || this.#askers.length > 0)) return this.#send({ retry: true });
    this.#settle(request.id, null);
    this.#keepAsking();
  }

  /** Forgets the request on its way. Whoever waited for it gets no answer. */
  #stopAsking(): void {
    this.#askTimer.stop();
    this.#answerTimer.stop();
    this.#request = null;
    for (const pause of this.#pauses) pause.wanted = false;
    this.#settle(Infinity, null);
  }

  /**
   * While a cube that can be asked is connected, the page is shown and nobody has paused the
   * checks, there is always a request on its way or a timer to send one.
   */
  #keepAsking(): void {
    const session = this.#session;
    if (!session || !this.#canAsk()) return this.#askTimer.stop();
    if (this.#request) return;
    if (this.#askers.length > 0) return this.#send();
    for (const by of this.#pauses) if (by.wanted) return this.#send({ by });
    if (this.#hiddenAt || this.#pauses.size > 0) return this.#askTimer.stop();
    const synced = session.tracking.status === "synced";
    if (synced) session.asks = 0;
    const askAt = (due: number) => this.#askTimer.start(Math.max(0, due - this.#options.clock.now()), () => this.#send());
    if (this.#state.cube.request === "unanswered") {
      this.#recovering = false;
      return askAt(session.askedAt + STATE_REQUEST_TIMEOUT_MS + SLOW_ASK_MS);
    }
    if (synced) {
      this.#recovering = false;
      return askAt(Math.min(session.snapshotAt + CHECK_MS, (session.movedAt ?? Infinity) + CHECK_AFTER_TURN_MS));
    }
    if (this.#askTimer.running && this.#recovering) return;
    this.#recovering = true;
    const wait = session.asks >= QUICK_ASKS ? SLOW_ASK_MS : session.asks === 0 ? FIRST_ASK_MS : ASK_MS;
    this.#askTimer.start(wait, () => this.#send());
  }

  // Time

  #now(): Moment {
    return { host: this.#options.clock.now(), wall: this.#options.wallClock().getTime() };
  }

  #since({ host, wall }: Moment): number {
    const now = this.#now();
    return Math.max(now.host - host, now.wall - wall);
  }

  #startBeating(): void {
    if (this.#beating) return;
    this.#beating = true;
    this.#lastBeat = this.#now();
    this.#beatTimer.start(BEAT_MS, () => this.#beat());
  }

  #beat(): void {
    this.#noticePause();
    const recording = this.#state.recording.status === "recording";
    if (recording) {
      this.#setRecording(this.#recorded());
      this.#remind();
    }
    this.#beating = recording || hasLiveCube(this.#state);
    if (this.#beating) this.#beatTimer.start(BEAT_MS, () => this.#beat());
  }

  /** While hidden, timers run late anyway, so it waits until the page is shown again. */
  #noticePause(): void {
    if (this.#beating && this.#since(this.#lastBeat) > PAUSE_MS) this.#slept = true;
    this.#lastBeat = this.#now();
    if (!this.#slept || this.#hiddenAt) return;
    this.#slept = false;
    const session = this.#session;
    if (!session || !hasLiveCube(this.#state)) return;
    const followers = [...this.#followers];
    // Its end was before the sleep.
    this.#finishRecording(null);
    this.#stopAsking();
    session.tracking = afterPause(session.tracking);
    session.asks = 0;
    const { cube, recording } = this.#state;
    this.#set({
      cube: { ...cube, ...trackedCube(session.tracking, cube), request: "idle" },
      ...(recording.status === "recording" && { recording: { ...recording, ...this.#recorded() } }),
    });
    // Changing the state just now may have led to another cube.
    if (session === this.#session) this.#addNews({ type: "slept", tracking: session.tracking }, followers);
    this.#tellNews();
    if (this.#canAsk() && this.#pauses.size === 0 && !this.#request) this.#send();
  }

  // Recording

  /** The parts of the recording that change while it runs. */
  #recorded(): Pick<LabRecording, "eventCount" | "durationMs" | "discontinuities"> {
    const recorder = this.#recorder!;
    return {
      eventCount: recorder.eventCount,
      durationMs: recorder.durationMs(this.#options.clock.now()),
      discontinuities: this.#session!.tracking.discontinuities - this.#breaksBefore,
    };
  }

  /** Waits while a problem is showing, so as not to hide it. */
  #remind(): void {
    const { recording, message } = this.#state;
    const due = Math.floor(recording.durationMs / REMIND_MS);
    if (due <= this.#reminders || message?.kind === "problem") return;
    this.#reminders = due;
    const minutes = Math.round((due * REMIND_MS) / 60_000);
    this.#say("recording", "info", `You have been recording for ${minutes} minutes. Stop and save soon: until then the recording exists only in this page.`);
  }

  #startRecording(): void {
    const { recording } = this.#state;
    if (recording.status === "recording") return;
    if (hasUnsavedRecording(this.#state)) {
      const first = recording.exported ? "Check that the last file is in your downloads first." : "Save or throw away the last recording first.";
      return this.#say("recording", "problem", first);
    }
    if (!hasLiveCube(this.#state)) {
      const inReplay = this.#state.connection.kind === "replay";
      return this.#say("connection", "problem", inReplay ? "Leave the replay and connect a cube before you record." : "Connect a cube before you record.");
    }
    this.#loading = null;
    const { app, clock, wallClock } = this.#options;
    const { tracking, device } = this.#session!;
    const { label, expectedAlgorithm, notes } = recording.status === "none" ? recording : NO_DETAILS;
    const details = { label, expectedAlgorithm, notes };
    const startState = captureState(tracking);
    const recorder = new Recorder({ app, startedAt: wallClock(), startedAtHostMs: clock.now(), device: device.info, startState, details });
    this.#recorder = recorder;
    this.#breaksBefore = tracking.discontinuities;
    this.#reminders = 0;
    this.#clearMessage("recording", "replay");
    this.#set({ recording: { ...NOTHING.recording, ...details, status: "recording", startState } });
    this.#startBeating();
    this.#checkStart(recorder, tracking);
  }

  /**
   * A turn lost just before the start would make its state wrong. So the cube is asked, and
   * if no turn came meanwhile, its answer is the start.
   */
  #checkStart(recorder: Recorder, before: Tracking): void {
    const { moveCount } = this.#state.cube;
    const check = (answer: Confirmation | null) => {
      if (recorder !== this.#recorder || this.#state.recording.startChecked !== null) return;
      this.#startTimer.stop();
      if (!answer?.confirmed) return this.#setRecording({ startChecked: false });
      const { tracking } = answer;
      if (this.#state.cube.moveCount === moveCount) {
        const startState = captureState(tracking);
        recorder.replaceStart(startState);
        return this.#setRecording({ startState, startChecked: true });
      }
      const joined = before.status === "synced" && tracking.discontinuities === before.discontinuities && !tracking.missedMoves;
      this.#setRecording({ startChecked: joined && tracking.snapshotMatched === true });
    };
    this.#startTimer.start(CONFIRM_MS, () => check(null));
    this.#confirm(check);
  }

  /**
   * It counts as stopped at once. The recorder goes on until the cube has confirmed the end,
   * so that the file has that snapshot and its replay ends on the same state.
   */
  #stopRecording(): void {
    if (this.#state.recording.status !== "recording") return;
    this.#endingAt = this.#options.clock.now();
    this.#clearMessage("recording");
    this.#setRecording({ ...this.#recorded(), status: "stopped", endState: captureState(this.#session!.tracking) });
    this.#endTimer.start(CONFIRM_MS, () => this.#finishRecording(null));
    const recorder = this.#recorder;
    // An answer that comes too late must not end the next recording.
    this.#confirm((answer) => void (recorder === this.#recorder && this.#finishRecording(answer)));
  }

  /** Ends the wait for the cube's answer, if there is one. */
  #finishRecording(answer: Confirmation | null): void {
    if (this.#endingAt === null) return;
    const { tracking } = this.#session!;
    const endState = captureState(tracking);
    this.#recorder!.stop(this.#endingAt, endState);
    this.#endingAt = null;
    this.#endTimer.stop();
    const { startChecked } = this.#state.recording;
    const endChecked = answer !== null && answer.confirmed && answer.tracking === tracking;
    this.#setRecording({ ...this.#recorded(), endState, endChecked, startChecked: startChecked ?? false });
  }

  #dropRecorder(): void {
    this.#recorder = null;
    this.#endingAt = null;
    this.#startTimer.stop();
    this.#endTimer.stop();
  }

  #editRecording(details: Partial<CaptureDetails>): void {
    const { recording } = this.#state;
    if (sameItems(recording, { ...recording, ...details })) return;
    this.#recorder?.edit(details);
    this.#setRecording({ ...details, exported: false, fileSeen: false });
  }

  #exportRecording(): void {
    if (this.#state.recording.status !== "stopped") return;
    this.#finishRecording(null);
    const capture = this.#recorder!.capture();
    const { text, loads, problems } = writeCapture(capture);
    try {
      this.#options.saveFile(fileName(capture), text);
    } catch {
      return this.#say("recording", "problem", "The browser did not accept the file. The recording is still here, so try again.");
    }
    this.#setRecording({ exported: problems.length === 0, fileSeen: false });
    if (problems.length > 0) {
      const outcome = loads
        ? "The file was made, but it is not a full copy, so the recording is kept here too."
        : "The file was made, but this app cannot open it, so the recording is kept here too.";
      return this.#say("recording", "problem", `${outcome} ${firstFew(problems)}`);
    }
    if (text.length > MAX_FILE_BYTES) {
      return this.#say("recording", "problem", `The file was sent to your browser's downloads. It is ${megabytes(text.length)}, which is too large for this app to replay.`);
    }
    this.#say("recording", "info", "The file was sent to your browser's downloads. The app cannot see whether it arrived, so check that it is there.");
  }

  /** The browser does not say whether a download worked. Only the user can. */
  #confirmFile(): void {
    if (this.#state.recording.exported) this.#setRecording({ fileSeen: true });
  }

  #discardRecording(): void {
    this.#dropRecorder();
    this.#clearMessage("recording");
    this.#set({ recording: NOTHING.recording });
  }

  // Replay

  async #loadReplay(file: File): Promise<void> {
    if (file.size > MAX_FILE_BYTES) {
      const limit = megabytes(MAX_FILE_BYTES);
      return this.#say("replay", "problem", `That file is ${megabytes(file.size)}. The app opens recordings of up to ${limit}.`);
    }
    const loading = (this.#loading = {});
    this.#say("replay", "info", "Opening the recording…");
    let result: ReturnType<typeof readCapture>;
    try {
      result = readCapture(await file.text());
    } catch {
      result = { ok: false, problems: ["The browser could not read the file."] };
    }
    if (this.#loading === null) return this.#clearMessage("replay");
    if (this.#loading !== loading) return;
    this.#loading = null;
    this.#noticePause();
    if (!result.ok) return this.#say("replay", "problem", `The recording was not opened. ${firstFew(result.problems)}`);
    this.#openReplay(result.capture, file.name, 1);
  }

  #openReplay(capture: CaptureFile, fileName: string, speed: ReplaySpeed): CaptureReplay {
    const device = new CaptureReplay(capture, this.#options.clock);
    device.setSpeed(speed);
    const { label, expectedAlgorithm, notes, device: info } = capture;
    this.#use(
      "replay",
      device,
      {
        connection: { ...NOTHING.connection, kind: "replay", status: info ? "connected" : "disconnected", info },
        replay: { label, expectedAlgorithm, notes, fileName, ...device.playback },
      },
      capture,
    );
    this.#replay = { capture, fileName, device };
    device.subscribePlayback(() => {
      if (this.#replay?.device !== device) return;
      const { replay, cube } = this.#state;
      const session = this.#session!;
      if (device.playback.status === "finished" && !capture.endState && session.tracking.status === "synced") {
        // The live session did not trust its state at the end, for a reason that is not an
        // event, such as a sleep of the page. So the replay must not claim to know it.
        session.tracking = afterPause(session.tracking);
        this.#setCube(trackedCube(session.tracking, cube));
      }
      this.#set({ replay: { ...replay, ...device.playback } }, replay.status === device.playback.status);
    });
    void device.connect();
    return device;
  }

  #restartReplay(): CaptureReplay | null {
    if (!this.#replay) return null;
    const { capture, fileName, device } = this.#replay;
    return this.#openReplay(capture, fileName, device.playback.speed);
  }

  #playReplay(): void {
    const device = this.#replay?.device;
    if (device?.playback.status === "finished") this.#restartReplay()?.play();
    else device?.play();
  }
}

/** The same items one level down. */
function sameItems(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.is(a[key as keyof typeof a], b[key as keyof typeof b]));
}

function append<T>(list: readonly T[], item: T, limit: number): readonly T[] {
  return [...list.slice(list.length >= limit ? 1 : 0), item];
}

/** The tracker's results as `LabCube` holds them. `old` has the last report. */
function trackedCube(tracking: Tracking, old: LabCube): Partial<LabCube> {
  const { state, source, serial, status, reason, missedMoves, discontinuities, snapshotMatched } = tracking;
  let current: CaptureCubeState | null = null;
  if (state && source) {
    current = { facelets: toFacelets(state), source, deviceSerial: serial };
    if (sameItems(old.current, current)) current = old.current;
  }
  return {
    current,
    sync: status,
    syncReason: reason,
    missedMoves,
    discontinuities,
    lastReportMatched: old.lastReport?.source === "device" ? snapshotMatched : null,
  };
}

/** A saved address is used without asking, so say how to change it where it may be to blame. */
function withHint(message: string): string {
  if (!message.includes("(Code: lost-while-checking)")) return message;
  return `${message} If this keeps happening, or this is another cube, open “Saved MAC address” where you connect the cube, and forget it.`;
}

function firstFew(problems: readonly string[]): string {
  const more = problems.length > 3 ? " There is more like this." : "";
  return problems.slice(0, 3).join(" ") + more;
}

function megabytes(bytes: number): string {
  return `${Math.ceil(bytes / 1_000_000)} MB`;
}

/** Such as "cube-2026-01-31-093000-slow-m-slices.json", in local time. */
function fileName({ startedAt, label }: CaptureFile): string {
  const at = new Date(startedAt);
  const two = (value: number) => String(value).padStart(2, "0");
  const date = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join("-");
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join("");
  const words = (label ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return `${["cube", date, time, ...words].join("-").slice(0, 60)}.json`;
}
