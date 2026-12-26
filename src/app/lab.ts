/**
 * The Lab's controller: joins the devices, the tracker, the recorder and replays, and
 * gives the screens one `LabState`. src/app/types.ts says how it must behave.
 *
 * It never claims more than its parts know. The tracker alone decides what the state is
 * and whether it is in sync. This file only asks the cube for snapshots until it is, and
 * tells the tracker when the page was asleep.
 */
import { readCapture, writeCapture } from "../capture/file";
import { captureState, Recorder } from "../capture/recorder";
import { CaptureReplay } from "../capture/replay";
import type { CaptureCubeState, CaptureDetails, CaptureFile, ReplaySpeed } from "../capture/types";
import type { QuarterTurn } from "../cube/moves";
import { toFacelets, type KPuzzle } from "../cube/state";
import { callSafely } from "../device/delivery";
import { SimulatedCube, type Clock, type SimulatedCubeOptions } from "../device/simulated";
import { startTracking, track, type Tracking } from "../device/tracker";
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
 * themselves within the first wait. The tracker can need 6 snapshots, so slow down only
 * after that. A cube that does not answer is asked slowly too.
 */
const FIRST_ASK_MS = 500;
const ASK_MS = 1000;
const SLOW_ASK_MS = 5000;
const QUICK_ASKS = 8;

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
  discontinuities: 0,
  exported: false,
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
  /** Bad-data messages shown since connecting. A cube can send bad data many times a second. */
  readonly complaints: Set<string>;
}

interface OpenReplay {
  capture: CaptureFile;
  fileName: string;
  device: CaptureReplay;
}

/** What a message is about, so that it can go once that no longer applies. */
type Topic = "connection" | "address" | "request" | "recording" | "replay";

/** True if closing the page now would lose a recording. */
export function hasUnsavedRecording({ recording }: LabState): boolean {
  return recording.status === "recording" || (recording.status === "stopped" && !recording.exported);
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
  #askTimer: Timer;
  #answerTimer: Timer;
  /** Tells a newer request for a snapshot from an older one. */
  #asked = 0;

  #recorder: Recorder | null = null;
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
  }

  /** Disconnects and stops everything. An unsaved recording is lost, so ask first. */
  close(): void {
    this.#leaveSession();
    this.#recorder = null;
    this.#beatTimer.stop();
    this.#beating = false;
    this.#set({ ...NO_SESSION, recording: NOTHING.recording, message: null });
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

  // Devices

  /** Replaces the current device. A running recording stops, and is kept. */
  #use(kind: DeviceKind, device: CubeDevice, changes: Partial<LabState> = {}, capture?: CaptureFile): Session {
    this.#stopRecording();
    this.#leaveSession();
    const session: Session = {
      kind,
      device,
      tracking: startTracking(this.#options.cube, capture),
      stopListening: () => {},
      asks: 0,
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
    return session;
  }

  /** Lets go of the device. The state still shows it, so replace that too. */
  #leaveSession(): void {
    const session = this.#session;
    this.#session = null;
    this.#replay = null;
    this.#loading = null;
    this.#askTimer.stop();
    this.#answerTimer.stop();
    session?.stopListening();
    void session?.device.disconnect();
    this.#answerPrompt?.(null);
    this.#answerPrompt = null;
  }

  #receive(session: Session, event: DeviceEvent): void {
    this.#noticePause();
    const old = this.#state;
    const live = session.kind !== "replay";
    session.tracking = track(session.tracking, event);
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
        if (event.source === "device") cube.request = "idle";
        break;
      case "battery":
        changes.batteryPercent = event.percent;
        break;
      case "gyro":
        changes.gyro = event;
        break;
    }

    if (event.type !== "gyro") changes.cube = { ...cube, ...trackedCube(session.tracking, cube) };
    changes.log =
      event.type === "gyro"
        ? { ...old.log, gyro: append(old.log.gyro, event, GYRO_LOG_LIMIT) }
        : { ...old.log, events: append(old.log.events, event, EVENT_LOG_LIMIT) };
    if (old.recording.status === "recording") {
      this.#recorder!.add(event);
      changes.recording = { ...old.recording, ...this.#recorded() };
    }
    this.#set(changes, event.type === "gyro");
    if (live) this.#follow(session, event);
  }

  /** What a live cube's event leads to, once the state shows it. */
  #follow(session: Session, event: DeviceEvent): void {
    // A listener may have changed the cube just now.
    if (session !== this.#session) return;
    if (event.type === "connection") {
      this.#askTimer.stop();
      this.#answerTimer.stop();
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
        if (this.#canAsk()) this.#ask(false);
        void session.device.send("requestInfo");
        void session.device.send("requestBattery");
      }
    } else if (event.type === "facelets" && event.source === "device") {
      this.#answerTimer.stop();
      this.#clearMessage("request");
    } else if (event.type === "error") {
      if (event.code === "connection-failed") this.#say("connection", "problem", withHint(event.message));
      if (event.code === "unexpected-data" && !session.complaints.has(event.message)) {
        session.complaints.add(event.message);
        this.#say("connection", "problem", event.message);
      }
    }
    this.#keepAsking();
  }

  #connect(): void {
    const { status, kind } = this.#state.connection;
    if (kind === "replay" || status !== "disconnected") return;
    this.#loading = null;
    // The same object each time, so that a recording can go on after a reconnection.
    const session = kind === "bluetooth" ? this.#session! : this.#use("bluetooth", this.#options.createBluetoothCube());
    let given: string | null = null;
    const requestMac = async (request: MacRequest) => (given = await this.#findMac(session, request));
    const onProgress = (progress: string) => {
      if (session === this.#session) this.#set({ connection: { ...this.#state.connection, progress } });
    };
    session.device.connect({ requestMac, onProgress }).then(
      () => given && this.#rememberMac(given),
      () => {}, // Its events have told the story.
    );
  }

  #disconnect(): void {
    this.#loading = null;
    if (this.#state.connection.kind !== "replay") return void this.#session?.device.disconnect();
    this.#leaveSession();
    this.#clearMessage("replay", "connection");
    this.#set(NO_SESSION);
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

  #requestState(): void {
    if (this.#canAsk() && this.#state.cube.request !== "waiting") this.#ask(true);
  }

  #ask(byUser: boolean): void {
    const session = this.#session!;
    const asked = ++this.#asked;
    session.asks += 1;
    this.#askTimer.stop();
    this.#clearMessage("request");
    // Before sending, because the simulated cube answers at once.
    this.#setCube({ request: "waiting" });
    this.#answerTimer.start(STATE_REQUEST_TIMEOUT_MS, () => {
      this.#setCube({ request: "unanswered" });
      this.#keepAsking();
    });
    void session.device.send("requestFacelets").then((result) => {
      if (result.status === "sent" || asked !== this.#asked || this.#state.cube.request !== "waiting") return;
      this.#answerTimer.stop();
      this.#setCube({ request: "idle" });
      if (byUser) this.#say("request", "problem", "The app could not ask the cube for its state. Tap Check cube to try again.");
      this.#keepAsking();
    });
  }

  /** While not in sync there is always a request on its way, or a timer to send one. */
  #keepAsking(): void {
    const session = this.#session;
    if (!session || !this.#canAsk() || session.tracking.status === "synced") {
      if (session) session.asks = 0;
      return this.#askTimer.stop();
    }
    const { request } = this.#state.cube;
    if (request === "waiting" || this.#askTimer.running) return;
    const slow = request === "unanswered" || session.asks >= QUICK_ASKS;
    this.#askTimer.start(slow ? SLOW_ASK_MS : session.asks === 0 ? FIRST_ASK_MS : ASK_MS, () => this.#ask(false));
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
    session.tracking = afterPause(session.tracking);
    session.asks = 0;
    this.#answerTimer.stop();
    const { cube, recording } = this.#state;
    this.#set({
      cube: { ...cube, ...trackedCube(session.tracking, cube), request: "idle" },
      ...(recording.status === "recording" && { recording: { ...recording, ...this.#recorded() } }),
    });
    if (this.#canAsk()) this.#ask(false);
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
    if (hasUnsavedRecording(this.#state)) return this.#say("recording", "problem", "Save or throw away the last recording first.");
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
    this.#recorder = new Recorder({ app, startedAt: wallClock(), startedAtHostMs: clock.now(), device: device.info, startState, details });
    this.#breaksBefore = tracking.discontinuities;
    this.#reminders = 0;
    this.#clearMessage("recording", "replay");
    this.#set({ recording: { ...NOTHING.recording, ...details, status: "recording", startState } });
    this.#startBeating();
  }

  #stopRecording(): void {
    if (this.#state.recording.status !== "recording") return;
    const endState = captureState(this.#session!.tracking);
    this.#recorder!.stop(this.#options.clock.now(), endState);
    this.#clearMessage("recording");
    this.#setRecording({ ...this.#recorded(), status: "stopped", endState });
  }

  #editRecording(details: Partial<CaptureDetails>): void {
    const { recording } = this.#state;
    if (sameItems(recording, { ...recording, ...details })) return;
    this.#recorder?.edit(details);
    this.#setRecording({ ...details, exported: false });
  }

  #exportRecording(): void {
    if (this.#state.recording.status !== "stopped") return;
    const capture = this.#recorder!.capture();
    const { text, loads, problems } = writeCapture(capture);
    try {
      this.#options.saveFile(fileName(capture), text);
    } catch {
      return this.#say("recording", "problem", "The browser did not accept the file. The recording is still here, so try again.");
    }
    this.#setRecording({ exported: problems.length === 0 });
    if (problems.length > 0) {
      const outcome = loads
        ? "The file was made, but it is not a full copy, so the recording is kept here too."
        : "The file was made, but this app cannot open it, so the recording is kept here too.";
      return this.#say("recording", "problem", `${outcome} ${firstFew(problems)}`);
    }
    if (text.length > MAX_FILE_BYTES) {
      return this.#say("recording", "problem", `The file is in your browser's downloads. It is ${megabytes(text.length)}, which is too large for this app to replay.`);
    }
    // The browser does not say whether a download worked.
    this.#say("recording", "info", "The file went to your browser's downloads. Check that it is there before you start another recording.");
  }

  #discardRecording(): void {
    this.#recorder = null;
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
      const { replay } = this.#state;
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

/**
 * A long sleep of the page counts as a reconnection, because the browser may have dropped
 * events: the state is not trusted, or joined to later moves, until the next snapshot.
 */
function afterPause(tracking: Tracking): Tracking {
  return track(tracking, { type: "connection", status: "connected", info: null, reason: null, seq: 0, hostReceivedMs: 0, deviceMs: null });
}

/** A saved address is used without asking, so say how to change it where it may be to blame. */
function withHint(message: string): string {
  if (!message.includes("(Code: lost-while-checking)")) return message;
  return `${message} If this keeps happening, or this is another cube, open Saved MAC address on the Cube screen and forget it.`;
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
