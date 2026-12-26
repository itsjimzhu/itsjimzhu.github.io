/**
 * Turns captures into text and back. Files are untrusted: anyone may have made or
 * edited one, so every field is checked.
 *
 * Reading and writing both copy only the fields named here. Anything else, such as a
 * device name that a driver let slip or someone added, is dropped.
 */
import { readPieces } from "../cube/facelets";
import { isQuarterTurn, OUTER_MOVES } from "../cube/moves";
import type { ConnectionEvent, DeviceEvent, DeviceInfo } from "../device/types";
import { CAPTURE_FORMAT, CAPTURE_VERSION, type CaptureCubeState, type CaptureFile } from "./types";

export type ReadResult =
  | { ok: true; capture: CaptureFile }
  /** Plain English, at least one. */
  | { ok: false; problems: string[] };

const MAX_PROBLEMS = 10;

/** Never throws. */
export function readCapture(text: string): ReadResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return refuse("The file is not valid JSON. It may be damaged, cut short or not a recording.");
  }
  if (!isObject(json) || json.format !== CAPTURE_FORMAT) {
    return refuse("This is not a cube recording made by this app.");
  }
  if (json.version !== CAPTURE_VERSION) {
    const version = json.version === undefined ? "does not say its version" : `has version ${describe(json.version)}`;
    return refuse(`This recording ${version}, but this copy of the app can only read version ${CAPTURE_VERSION}.`);
  }
  const problems: string[] = [];
  let count = 0;
  const capture = captureFile(json, "", (path, problem) => {
    count += 1;
    if (count <= MAX_PROBLEMS) problems.push(sentence(path, problem));
  });
  if (count === 0) return { ok: true, capture };
  const more = count - MAX_PROBLEMS;
  if (more > 0) problems.push(more === 1 ? "There is 1 more problem." : `There are ${more} more problems.`);
  return { ok: false, problems };
}

/**
 * One event per line. This never refuses, so that a recording is not lost, but a value
 * that breaks the contract, such as NaN, is written as null and will not read back.
 */
export function writeCapture(capture: CaptureFile): string {
  const { events, ...rest } = captureFile(capture, "", () => {});
  const start = JSON.stringify(rest, null, 2).slice(0, -2);
  const lines = events.map((event) => `    ${JSON.stringify(event)}`);
  return `${start},\n  "events": [\n${lines.join(",\n")}\n  ]\n}\n`;
}

function refuse(problem: string): ReadResult {
  return { ok: false, problems: [problem] };
}

type Report = (path: string, problem: string) => void;
/** Returns a clean copy of the value. If it is wrong, reports that, and the result is useless. */
type Check<T> = (value: unknown, path: string, report: Report) => T;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (isObject(value)) return "an object";
  if (typeof value !== "string") return String(value);
  return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
}

/** "events[4].move" becomes "Event 5: "move"". */
function sentence(path: string, problem: string): string {
  const [, index, field] = /^events\[(\d+)\]\.?(.*)$/.exec(path) ?? [];
  if (index === undefined) return `"${path}" ${problem}.`;
  return `Event ${Number(index) + 1}${field ? `: "${field}"` : ""} ${problem}.`;
}

function leaf<T>(expected: string, accepts: (value: unknown) => boolean): Check<T> {
  return (value, path, report) => {
    if (accepts(value)) return value as T;
    report(path, value === undefined ? "is missing" : `must be ${expected}, not ${describe(value)}`);
    return null as T;
  };
}

function oneOf<T extends string>(...options: readonly T[]): Check<T> {
  const list = options.map((option) => `"${option}"`).join(", ");
  return leaf<T>(options.length === 1 ? list : `one of ${list}`, (value) => options.includes(value as T));
}

function nullable<T>(check: Check<T>): Check<T | null> {
  return (value, path, report) => (value === null ? null : check(value, path, report));
}

/** `fields` must name every field of T, so a change to the contract does not go unnoticed. */
function object<T extends object>(fields: { [K in keyof T]-?: Check<T[K]> }): Check<T> {
  const entries = Object.entries(fields) as [string, Check<unknown>][];
  return (value, path, report) => {
    if (!isObject(value)) {
      report(path, value === undefined ? "is missing" : `must be an object, not ${describe(value)}`);
      return null as unknown as T;
    }
    const copy: Record<string, unknown> = {};
    for (const [key, check] of entries) copy[key] = check(value[key], path ? `${path}.${key}` : key, report);
    return copy as T;
  };
}

const text = leaf<string>("text", (value) => typeof value === "string");
const yesOrNo = leaf<boolean>("true or false", (value) => typeof value === "boolean");
const nothing = leaf<null>("null", (value) => value === null);
/** Larger numbers are never real, and sums of them could overflow. */
const number = leaf<number>("a number", (value) => Math.abs(asNumber(value)) <= Number.MAX_SAFE_INTEGER);
const wholeNumber = leaf<number>("a whole number", Number.isSafeInteger);
const seq = leaf<number>("a whole number, 0 or above", (value) => Number.isSafeInteger(value) && asNumber(value) >= 0);
const byte = leaf<number>(
  "a whole number from 0 to 255",
  (value) => Number.isInteger(value) && asNumber(value) >= 0 && asNumber(value) <= 255,
);
const time = leaf<string>('a UTC time such as "2026-01-31T09:30:00.000Z"', (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value)) return false;
  const date = new Date(value);
  // The comparison refuses 30 February, which would otherwise become 2 March.
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 19) === value.slice(0, 19);
});

function asNumber(value: unknown): number {
  return typeof value === "number" ? value : NaN;
}

const deviceInfo = object<DeviceInfo>({
  kind: oneOf("bluetooth", "simulated", "replay"),
  protocol: nullable(text),
  hardwareVersion: nullable(text),
  softwareVersion: nullable(text),
  capabilities: object<DeviceInfo["capabilities"]>({
    gyro: yesOrNo,
    battery: yesOrNo,
    commands: object<DeviceInfo["capabilities"]["commands"]>({
      requestFacelets: yesOrNo,
      requestBattery: yesOrNo,
      requestInfo: yesOrNo,
    }),
  }),
});

const possibleFacelets: Check<string> = (value, path, report) => {
  const facelets = text(value, path, report);
  if (typeof facelets === "string") {
    const pieces = readPieces(facelets);
    if (!pieces.ok) report(path, `is not a possible cube. ${pieces.problem.message.replace(/\.$/, "")}`);
  }
  return facelets;
};

const cubeState = object<CaptureCubeState>({
  facelets: possibleFacelets,
  source: oneOf("device", "accumulated"),
  deviceSerial: nullable(byte),
});

/** The contract keeps addresses out of messages. This is a second line of defence. */
const message: Check<string> = (value, path, report) => {
  const checked = text(value, path, report);
  return checked && checked.replace(/\b[0-9a-f]{2}(?:[:-]?[0-9a-f]{2}){5}\b/gi, "[address removed]");
};

type EventOf<T extends DeviceEvent["type"]> = Extract<DeviceEvent, { type: T }>;

const base = { seq, hostReceivedMs: number, deviceMs: nullable(number) };

function connection(info: Check<DeviceInfo | null>, reason: Check<ConnectionEvent["reason"]>) {
  const status = oneOf("disconnected", "connecting", "connected");
  return object<ConnectionEvent>({ ...base, type: oneOf("connection"), status, info, reason });
}
const connected = connection(deviceInfo, nothing);
const connecting = connection(nothing, nothing);
const disconnected = connection(nothing, oneOf("requested", "lost", "cancelled", "failed"));

/** What a device observed is kept as it is, even if it is odd: only its type is checked. */
const eventTypes: { [T in DeviceEvent["type"]]: Check<EventOf<T>> } = {
  connection: (value, path, report) => {
    const status = isObject(value) ? value.status : null;
    const check = status === "connected" ? connected : status === "disconnected" ? disconnected : connecting;
    return check(value, path, report);
  },
  info: object<EventOf<"info">>({ ...base, type: oneOf("info"), info: deviceInfo }),
  move: object<EventOf<"move">>({
    ...base,
    type: oneOf("move"),
    move: oneOf(...OUTER_MOVES.filter(isQuarterTurn)),
    hostMoveMs: nullable(number),
    deviceSerial: nullable(wholeNumber),
  }),
  facelets: object<EventOf<"facelets">>({
    ...base,
    type: oneOf("facelets"),
    facelets: text,
    source: oneOf("device", "accumulated", "unknown"),
    deviceSerial: nullable(wholeNumber),
  }),
  gyro: object<EventOf<"gyro">>({
    ...base,
    type: oneOf("gyro"),
    quaternion: object<EventOf<"gyro">["quaternion"]>({ x: number, y: number, z: number, w: number }),
    angularVelocity: nullable(object<{ x: number; y: number; z: number }>({ x: number, y: number, z: number })),
  }),
  battery: object<EventOf<"battery">>({ ...base, type: oneOf("battery"), percent: number }),
  error: object<EventOf<"error">>({
    ...base,
    type: oneOf("error"),
    code: oneOf("connection-failed", "command-failed", "unexpected-data"),
    message,
  }),
};
const eventType = oneOf(...(Object.keys(eventTypes) as DeviceEvent["type"][]));

const events: Check<DeviceEvent[]> = (value, path, report) => {
  if (!Array.isArray(value)) {
    report(path, value === undefined ? "is missing" : `must be a list, not ${describe(value)}`);
    return [];
  }
  let last = -1;
  return value.map((item: unknown, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(item)) {
      report(at, `must be an object, not ${describe(item)}`);
      return null as unknown as DeviceEvent;
    }
    const type = eventType(item.type, `${at}.type`, report);
    if (type === null) return null as unknown as DeviceEvent;
    const event: DeviceEvent = eventTypes[type](item, at, report);
    if (event.seq !== null) {
      if (event.seq <= last) report(`${at}.seq`, `must be higher than in the event before, but ${event.seq} follows ${last}`);
      last = event.seq;
    }
    return event;
  });
};

const fields = object<CaptureFile>({
  format: oneOf(CAPTURE_FORMAT),
  version: leaf<typeof CAPTURE_VERSION>(String(CAPTURE_VERSION), (value) => value === CAPTURE_VERSION),
  app: object<CaptureFile["app"]>({ version: text, commit: nullable(text) }),
  clocks: object<CaptureFile["clocks"]>({
    host: object<CaptureFile["clocks"]["host"]>({ unit: oneOf("ms"), source: oneOf("performance.now") }),
    device: object<CaptureFile["clocks"]["device"]>({ unit: oneOf("ms"), source: oneOf("cube") }),
  }),
  startedAt: time,
  startedAtHostMs: number,
  endedAtHostMs: number,
  device: nullable(deviceInfo),
  label: nullable(text),
  expectedAlgorithm: nullable(text),
  notes: nullable(text),
  startState: nullable(cubeState),
  endState: nullable(cubeState),
  events,
});

const captureFile: Check<CaptureFile> = (value, path, report) => {
  const capture = fields(value, path, report);
  const { startedAtHostMs, endedAtHostMs } = capture;
  if (startedAtHostMs !== null && endedAtHostMs !== null && endedAtHostMs < startedAtHostMs) {
    report("endedAtHostMs", 'is before "startedAtHostMs"');
  }
  return capture;
};
