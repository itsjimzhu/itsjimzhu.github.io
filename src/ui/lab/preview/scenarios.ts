/** Scripted states for tests and screenshots. All data is synthetic, including the device name. */
import type { LabConnection, LabCube, LabRecording, LabReplay, LabState } from "../../../app/types";
import type { CaptureCubeState } from "../../../capture/types";
import { SOLVED_FACELETS } from "../../../cube/facelets";
import type { QuarterTurn } from "../../../cube/moves";
import { applyMove, applyMoves, loadCube, parseFacelets, solvedState, toFacelets } from "../../../cube/state";
import type { ConnectionEvent, DeviceEvent, DeviceInfo, DeviceKind, GyroEvent, MoveEvent } from "../../../device/types";

const NAME = "GAN-SYNTHETIC";
/** As the real controller says it. */
export const SENT = "The file was sent to your browser's downloads. The app cannot see whether it arrived, so check that it is there.";
const MOVES: QuarterTurn[] = ["R", "U", "R'", "U'", "F", "L'", "D", "B", "U", "R'", "F'", "D'", "L", "U'"];

const cube = await loadCube();
const scrambled = toFacelets(applyMoves(solvedState(cube), MOVES));

export function turnFacelets(facelets: string, move: QuarterTurn): string {
  const parsed = parseFacelets(cube, facelets);
  if (!parsed.ok) throw new Error(parsed.problem.message);
  return toFacelets(applyMove(parsed.state, move));
}

export const emptyState: LabState = {
  bluetoothSupported: true,
  macRemembered: false,
  connection: { kind: null, status: "disconnected", progress: null, deviceName: null, info: null, endReason: null },
  macPrompt: null,
  cube: {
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
  },
  batteryPercent: null,
  gyro: null,
  log: { events: [], gyro: [] },
  recording: {
    status: "none",
    label: null,
    expectedAlgorithm: null,
    notes: null,
    eventCount: 0,
    durationMs: 0,
    startState: null,
    endState: null,
    startChecked: null,
    endChecked: null,
    discontinuities: 0,
    exported: false,
    fileSeen: false,
  },
  replay: {
    status: "none",
    fileName: null,
    label: null,
    expectedAlgorithm: null,
    notes: null,
    speed: 1,
    position: 0,
    eventCount: 0,
    positionMs: 0,
    durationMs: 0,
  },
  message: null,
};

function infoOf(kind: DeviceKind): DeviceInfo {
  const real = kind !== "simulated";
  return {
    kind,
    protocol: real ? "gan-gen2" : null,
    hardwareVersion: real ? "1.0" : null,
    softwareVersion: real ? "1.2" : null,
    capabilities: {
      gyro: real,
      battery: real,
      commands: { requestFacelets: true, requestBattery: real, requestInfo: real },
    },
  };
}

function connectionEvent(seq: number, parts: Partial<ConnectionEvent>): ConnectionEvent {
  return {
    type: "connection",
    seq,
    hostReceivedMs: 20000 + seq * 180,
    deviceMs: null,
    status: "disconnected",
    info: null,
    reason: null,
    ...parts,
  };
}

export function gyroSample(seq: number): GyroEvent {
  const angle = seq / 40;
  return {
    type: "gyro",
    seq,
    hostReceivedMs: 25000 + seq * 20,
    deviceMs: null,
    quaternion: { x: Math.sin(angle) / 2, y: -0.12, z: 0.31, w: Math.cos(angle) },
    angularVelocity: { x: 1.5, y: -0.5, z: 12 },
  };
}

const moves = MOVES.map(
  (move, i): MoveEvent => ({
    type: "move",
    move,
    seq: i + 3,
    hostReceivedMs: 21000 + i * 210,
    deviceMs: i === 9 ? null : 900 + i * 208,
    hostMoveMs: i === 9 ? null : 20990 + i * 210,
    deviceSerial: (250 + i) & 255,
  }),
);

const snapshot = {
  type: "facelets",
  seq: 17,
  hostReceivedMs: 24100,
  deviceMs: null,
  facelets: scrambled,
  source: "device",
  deviceSerial: 7,
} as const;

const history: DeviceEvent[] = [
  connectionEvent(0, { status: "connecting" }),
  connectionEvent(1, { status: "connected", info: infoOf("bluetooth") }),
  { ...snapshot, seq: 2, hostReceivedMs: 20900, facelets: SOLVED_FACELETS, deviceSerial: 249 },
  ...moves,
  snapshot,
  { type: "battery", seq: 18, hostReceivedMs: 24200, deviceMs: null, percent: 82 },
];

const now: CaptureCubeState = { facelets: scrambled, source: "device", deviceSerial: 7 };
const samples = Array.from({ length: 50 }, (_, i) => gyroSample(i));

function connection(parts: Partial<LabConnection>): LabConnection {
  return { kind: "bluetooth", status: "connected", progress: null, deviceName: NAME, info: infoOf("bluetooth"), endReason: null, ...parts };
}

const connected: LabState = {
  ...emptyState,
  connection: connection({}),
  cube: {
    current: now,
    lastReport: snapshot,
    lastReportMatched: true,
    sync: "synced",
    syncReason: "snapshot",
    missedMoves: 0,
    discontinuities: 0,
    request: "idle",
    lastMove: moves.at(-1)!,
    moveCount: moves.length,
  },
  batteryPercent: 82,
  gyro: samples.at(-1)!,
  log: { events: history, gyro: samples },
};

const withCube = (parts: Partial<LabCube>): LabState => ({ ...connected, cube: { ...connected.cube, ...parts } });

function ended(reason: ConnectionEvent["reason"]): LabState {
  return {
    ...withCube({ sync: "lost", syncReason: "disconnected", missedMoves: null }),
    connection: connection({ status: "disconnected", info: null, endReason: reason }),
    batteryPercent: null,
    gyro: null,
    log: { events: [...history, connectionEvent(19, { reason })], gyro: samples },
  };
}

const connecting: LabState = {
  ...emptyState,
  connection: connection({ status: "connecting", info: null, progress: "Reading the cube's address" }),
  log: { events: [connectionEvent(0, { status: "connecting" })], gyro: [] },
};

/** The cube's report differed from our state, and we adopted it. */
const disagreed: Partial<LabCube> = { syncReason: "snapshot-mismatch", lastReportMatched: false, discontinuities: 1 };

const recording = (parts: Partial<LabRecording>): LabState => ({
  ...connected,
  recording: {
    ...emptyState.recording,
    status: "recording",
    label: "Synthetic: slow sexy move",
    expectedAlgorithm: "R U R' U'",
    eventCount: 3712,
    durationMs: 74200,
    startState: now,
    startChecked: true,
    ...parts,
  },
});

const replay = (parts: Partial<LabReplay>): LabState => ({
  ...connected,
  connection: connection({ kind: "replay", deviceName: null }),
  replay: {
    ...emptyState.replay,
    status: "paused",
    fileName: "synthetic-capture.json",
    label: "Synthetic: slow sexy move",
    expectedAlgorithm: "R U R' U'",
    eventCount: 3712,
    durationMs: 74200,
    ...parts,
  },
});

export const scenarios = {
  empty: emptyState,
  "no-bluetooth": { ...emptyState, bluetoothSupported: false },
  "address-saved": { ...emptyState, macRemembered: true },
  connecting,
  "mac-prompt": { ...connecting, macPrompt: { deviceName: NAME, isRetry: false } },
  "mac-retry": {
    ...connecting,
    macPrompt: { deviceName: NAME, isRetry: true },
    message: { id: 1, kind: "problem", text: "That is not a MAC address. It needs 6 pairs, such as AA:BB:CC:DD:EE:FF." },
  },
  reading: {
    ...connected,
    cube: { ...emptyState.cube, syncReason: "connected", request: "waiting" },
    batteryPercent: null,
    gyro: null,
    log: { events: history.slice(0, 2), gyro: [] },
  },
  connected,
  unreadable: {
    ...connected,
    cube: { ...emptyState.cube, syncReason: "invalid-facelets" },
    gyro: null,
    log: { events: history.slice(0, 2), gyro: [] },
  },
  disagreed: withCube(disagreed),
  "moves-arriving": withCube({ missedMoves: 1, lastReportMatched: null }),
  "out-of-sync": withCube({ sync: "lost", syncReason: "missing-moves", missedMoves: 2 }),
  unanswered: withCube({ request: "unanswered" }),
  "lost-connection": ended("lost"),
  failed: {
    ...emptyState,
    connection: connection({ status: "disconnected", info: null, endReason: "failed" }),
    log: { events: [connectionEvent(0, { status: "connecting" }), connectionEvent(1, { reason: "failed" })], gyro: [] },
    message: { id: 2, kind: "problem", text: "The cube did not answer in time." },
  },
  cancelled: {
    ...emptyState,
    connection: connection({ status: "disconnected", info: null, endReason: "cancelled" }),
    log: { events: [connectionEvent(0, { status: "connecting" }), connectionEvent(1, { reason: "cancelled" })], gyro: [] },
  },
  simulated: {
    ...connected,
    connection: connection({ kind: "simulated", deviceName: null, info: infoOf("simulated") }),
    cube: { ...connected.cube, current: { ...now, facelets: SOLVED_FACELETS }, lastMove: null, moveCount: 0 },
    batteryPercent: null,
    gyro: null,
    log: { events: [], gyro: [] },
  },
  recording: recording({}),
  "recording-disagreed": { ...recording({ discontinuities: 1 }), cube: withCube(disagreed).cube },
  "recording-out-of-sync": {
    ...recording({}),
    cube: withCube({ sync: "lost", syncReason: "missing-moves", missedMoves: 2 }).cube,
  },
  "recording-simulated-lost": {
    ...ended("lost"),
    connection: connection({ kind: "simulated", deviceName: null, status: "disconnected", info: null, endReason: "lost" }),
    recording: recording({}).recording,
  },
  "recording-lost": { ...ended("lost"), recording: recording({}).recording },
  "recording-stopped": recording({ status: "stopped", endState: now, endChecked: true }),
  "recording-stopped-disagreed": {
    ...recording({ status: "stopped", endState: now, endChecked: true, discontinuities: 1 }),
    cube: withCube(disagreed).cube,
  },
  "recording-saved": {
    ...recording({ status: "stopped", endState: now, endChecked: true, exported: true }),
    message: { id: 3, kind: "info", text: SENT },
  },
  "recording-stopping": recording({ status: "stopped", endState: { ...now, source: "accumulated" } }),
  "recording-unchecked": recording({
    status: "stopped",
    endState: { ...now, source: "accumulated" },
    startChecked: false,
    endChecked: false,
  }),
  "recording-end-unknown": recording({ status: "stopped", endState: null, endChecked: false }),
  "recording-file-seen": recording({ status: "stopped", endState: now, endChecked: true, exported: true, fileSeen: true }),
  "recording-not-clean": {
    ...recording({ status: "stopped", endState: now, endChecked: true }),
    message: {
      id: 4,
      kind: "problem",
      text:
        "The file was made, but it is not a full copy, so the recording is kept here too. " +
        'Event 12: "deviceMs" must be a number, not NaN. It was left empty. ' +
        'Event 40: "deviceSerial" must be a whole number, not NaN. It was left empty. ' +
        'Event 41: "percent" must be a number, not NaN. The event was left out. There is more like this.',
    },
  },
  "replay-paused": replay({}),
  "replay-playing": replay({ status: "playing", speed: 2, position: 1500, positionMs: 30100 }),
  "replay-finished": replay({ status: "finished", position: 3712, positionMs: 74200 }),
} satisfies Record<string, LabState>;

export type ScenarioName = keyof typeof scenarios;
