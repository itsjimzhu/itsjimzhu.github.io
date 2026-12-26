/**
 * Turns captures into text and back. Files are untrusted: anyone may have made or
 * edited one, so every field is checked.
 *
 * Reading and writing both copy only the fields named here. Anything else, such as a
 * device name that a driver let slip or someone added, is dropped. Fields that could
 * hold a name or address by mistake are dropped too, unless they look as they should.
 */
import { readPieces } from "../cube/facelets";
import { isQuarterTurn, OUTER_MOVES } from "../cube/moves";
import type { ConnectionEvent, ConnectionStatus, DeviceEvent, DeviceInfo } from "../device/types";
import { CAPTURE_FORMAT, CAPTURE_VERSION, type CaptureCubeState, type CaptureFile } from "./types";

export type ReadResult =
  | { ok: true; capture: CaptureFile }
  /** Plain English, at least one. */
  | { ok: false; problems: string[] };

export interface WriteResult {
  text: string;
  /**
   * False if `text` is no use as a recording: `readCapture` would refuse it, or it lacks
   * the whole list of events. That takes a wrong value outside the events that cannot
   * be null, such as the start time. Keep the recording then.
   */
  loads: boolean;
  /**
   * What the file lacks or has changed, and why, in plain English. Empty if it holds the
   * whole recording. What stops the file from loading comes first.
   */
  problems: string[];
}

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
  const problems = new ProblemList();
  const capture = captureFile(json, "", {
    writing: false,
    problem: (path, problem) => problems.add(sentence(path, problem)),
    changed: () => {},
  });
  return problems.count === 0 ? { ok: true, capture } : { ok: false, problems: problems.lines() };
}

/**
 * One event per line. A wrong value never costs the rest of the recording:
 * - A move with a wrong device time or serial is kept, with null there: losing the turn
 *   would cost more.
 * - Any other event that breaks the contract is left out, which shows as a gap in `seq`.
 * - Anything else that is wrong is saved as null, if the contract allows null there.
 *
 * Show the user `problems`, and do not discard the recording while there are any.
 */
export function writeCapture(capture: CaptureFile): WriteResult {
  const fatal: string[] = [];
  const changes = new ProblemList();
  const { events, ...rest } = captureFile(capture, "", {
    writing: true,
    problem: (path, problem) => fatal.push(sentence(path, problem)),
    changed: (change) => changes.add(change),
  });
  const start = JSON.stringify(rest, null, 2).slice(0, -2);
  const lines = events.map((event) => `    ${JSON.stringify(event)}`);
  const text = `${start},\n  "events": [\n${lines.join(",\n")}\n  ]\n}\n`;
  return { text, loads: fatal.length === 0, problems: [...fatal, ...changes.lines()] };
}

/** Keeps the first few and counts the rest, because a file can have a million. */
class ProblemList {
  count = 0;
  #first: string[] = [];

  add(problem: string): void {
    this.count += 1;
    if (this.count <= MAX_PROBLEMS) this.#first.push(problem);
  }

  lines(): string[] {
    const more = this.count - MAX_PROBLEMS;
    if (more <= 0) return this.#first;
    return [...this.#first, more === 1 ? "There is 1 more problem." : `There are ${more} more problems.`];
  }
}

function refuse(problem: string): ReadResult {
  return { ok: false, problems: [problem] };
}

interface Report {
  /** Writing puts right what it can. Reading refuses instead. */
  writing: boolean;
  problem(path: string, problem: string): void;
  /** Something was left out or replaced, and the result is good. A full sentence. */
  changed(change: string): void;
}
/** Returns a clean copy of the value. If it reports a problem, the result is useless. */
type Check<T> = (value: unknown, path: string, report: Report) => T;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (isObject(value)) return "an object";
  if (typeof value !== "string") return String(value);
  return JSON.stringify(withoutAddresses(value.length > 40 ? `${value.slice(0, 40)}…` : value));
}

/** "events[4].move" becomes "Event 5: "move"". */
function sentence(path: string, problem: string): string {
  const [, index, field] = /^events\[(\d+)\]\.?(.*)$/.exec(path) ?? [];
  if (index === undefined) return `"${path}" ${problem}.`;
  return `Event ${Number(index) + 1}${field ? `: "${field}"` : ""} ${problem}.`;
}

/** Sets problems aside, so that the caller can decide what they cost. */
function collect(): Report & { problems: string[]; changes: string[] } {
  const problems: string[] = [];
  const changes: string[] = [];
  return {
    writing: true,
    problems,
    changes,
    problem: (path, problem) => problems.push(sentence(path, problem)),
    changed: (change) => changes.push(change),
  };
}

function leaf<T>(expected: string, accepts: (value: unknown) => boolean): Check<T> {
  return (value, path, report) => {
    if (accepts(value)) return value as T;
    report.problem(path, value === undefined ? "is missing" : `must be ${expected}, not ${describe(value)}`);
    return null as T;
  };
}

function among<T extends string>(options: readonly T[]): Check<T> {
  const list = options.map((option) => `"${option}"`).join(", ");
  return leaf<T>(options.length === 1 ? list : `one of ${list}`, (value) => options.includes(value as T));
}

/** Name the contract's type as T: then this does not compile until every value is listed. */
function oneOf<T extends string>(options: Record<T, unknown>): Check<T> {
  return among(Object.keys(options) as T[]);
}

function nullable<T>(check: Check<T>): Check<T | null> {
  return (value, path, report) => (value === null ? null : check(value, path, report));
}

/** The same, but when writing, null replaces a wrong value. Not for use inside events. */
function nullIfWrong<T>(check: Check<T>): Check<T | null> {
  return (value, path, report) => {
    if (value === null) return null;
    if (!report.writing) return check(value, path, report);
    const inner = collect();
    const copy = check(value, path, inner);
    if (inner.problems.length === 0) {
      inner.changes.forEach(report.changed);
      return copy;
    }
    report.changed(`"${path}" was left empty. ${inner.problems[0]}`);
    return null;
  };
}

/** The same, for a field of an event that is worth keeping without it. */
function emptyIfWrong<T>(check: Check<T>): Check<T | null> {
  return (value, path, report) => {
    if (value === null) return null;
    if (!report.writing) return check(value, path, report);
    const inner = collect();
    const copy = check(value, path, inner);
    if (inner.problems.length === 0) return copy;
    report.changed(`${inner.problems[0]} It was left empty.`);
    return null;
  };
}

/** `fields` must name every field of T, so a change to the contract does not go unnoticed. */
function object<T extends object>(fields: { [K in keyof T]-?: Check<T[K]> }): Check<T> {
  const entries = Object.entries(fields) as [string, Check<unknown>][];
  return (value, path, report) => {
    if (!isObject(value)) {
      report.problem(path, value === undefined ? "is missing" : `must be an object, not ${describe(value)}`);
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

const ADDRESS_REMOVED = "[address removed]";

/**
 * Takes out what looks like a MAC address, however it is written. Digits alone are
 * ambiguous, so they count only as six pairs joined by ":", "-" or "_": a time such as
 * 202612270930 stays.
 */
function withoutAddresses(text: string): string {
  const unlessDigits = (found: string) => (/[a-f]/i.test(found) ? ADDRESS_REMOVED : found);
  return (
    text
      // AA:BB:CC:DD:EE:FF, but not the date and time 2026-12-27-09-30-00.
      .replace(/[0-9a-f]{2}([:_-])[0-9a-f]{2}(?:\1[0-9a-f]{2}){4,}/gi, (found, _joint, at: number) =>
        /\d/.test(text[at - 1] ?? "") ? unlessDigits(found) : ADDRESS_REMOVED,
      )
      // AA BB CC DD EE FF
      .replace(/(?<![0-9a-z])[0-9a-f]{2}( |\.|, ?)[0-9a-f]{2}(?:\1[0-9a-f]{2}){4,}(?![0-9a-z])/gi, unlessDigits)
      // AABB.CCDD.EEFF
      .replace(/(?<![0-9a-f])[0-9a-f]{4}([ .:_-])[0-9a-f]{4}\1[0-9a-f]{4}(?![0-9a-f])/gi, unlessDigits)
      // AABBCCDDEEFF, but not the end of 1.2345678901234e-7.
      .replace(/[0-9a-f]{12,}/gi, (found, at: number) =>
        text[at - 1] === "." && /^\d+e\d*$/.test(found) ? found : unlessDigits(found),
      )
  );
}

/** Text from the cube or its driver, dropped if it could be a name or an address. */
function plain(looksRight: RegExp): Check<string | null> {
  return (value, path, report) => {
    const checked = text(value, path, report);
    if (checked === null || (looksRight.test(checked) && withoutAddresses(checked) === checked)) return checked;
    report.changed(sentence(path, "was left empty, because it could hold a name or address"));
    return null;
  };
}
/** Such as "1.12". device/bluetooth.ts has the same rule. */
const versionNumber = plain(/^\d{1,3}(\.\d{1,3}){1,3}$/);
/** Such as "gan-gen2". */
const protocolId = plain(/^[a-z][a-z0-9-]{0,23}$/);

const deviceInfo = object<DeviceInfo>({
  kind: oneOf<DeviceInfo["kind"]>({ bluetooth: true, simulated: true, replay: true }),
  protocol: nullable(protocolId),
  hardwareVersion: nullable(versionNumber),
  softwareVersion: nullable(versionNumber),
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
    if (!pieces.ok) report.problem(path, `is not a possible cube. ${pieces.problem.message.replace(/\.$/, "")}`);
  }
  return facelets;
};

const cubeState = object<CaptureCubeState>({
  facelets: possibleFacelets,
  source: oneOf<CaptureCubeState["source"]>({ device: true, accumulated: true }),
  deviceSerial: nullable(byte),
});

/** The contract keeps addresses out of messages. This is a second line of defence. */
const message: Check<string> = (value, path, report) => {
  const checked = text(value, path, report);
  if (checked === null) return checked;
  const clean = withoutAddresses(checked);
  if (clean !== checked) report.changed(sentence(path, "held what looks like an address, which was removed"));
  return clean;
};

/** It need not be a possible cube, but other text could hold a name or address. */
const faceletLetters: Check<string> = (value, path, report) => {
  const checked = text(value, path, report);
  if (checked !== null && !/^[URFDLB]+$/.test(checked)) {
    report.problem(path, "must hold only the letters U, R, F, D, L and B");
  }
  return checked;
};

type EventOf<T extends DeviceEvent["type"]> = Extract<DeviceEvent, { type: T }>;

const base = { seq, hostReceivedMs: number, deviceMs: nullable(number) };

function connection(info: Check<DeviceInfo | null>, reason: Check<ConnectionEvent["reason"]>) {
  const status = oneOf<ConnectionStatus>({ disconnected: true, connecting: true, connected: true });
  return object<ConnectionEvent>({ ...base, type: among(["connection"]), status, info, reason });
}
const connected = connection(deviceInfo, nothing);
const connecting = connection(nothing, nothing);
const disconnected = connection(
  nothing,
  oneOf<NonNullable<ConnectionEvent["reason"]>>({ requested: true, lost: true, cancelled: true, failed: true }),
);

/** What a device observed is kept as it is, even if it is odd: only its type is checked. */
const eventTypes: { [T in DeviceEvent["type"]]: Check<EventOf<T>> } = {
  connection: (value, path, report) => {
    const status = isObject(value) ? value.status : null;
    const check = status === "connected" ? connected : status === "disconnected" ? disconnected : connecting;
    return check(value, path, report);
  },
  info: object<EventOf<"info">>({ ...base, type: among(["info"]), info: deviceInfo }),
  move: object<EventOf<"move">>({
    ...base,
    deviceMs: emptyIfWrong(number),
    type: among(["move"]),
    move: among(OUTER_MOVES.filter(isQuarterTurn)),
    hostMoveMs: nullable(number),
    deviceSerial: emptyIfWrong(wholeNumber),
  }),
  facelets: object<EventOf<"facelets">>({
    ...base,
    type: among(["facelets"]),
    facelets: faceletLetters,
    source: oneOf<EventOf<"facelets">["source"]>({ device: true, accumulated: true, unknown: true }),
    deviceSerial: nullable(wholeNumber),
  }),
  gyro: object<EventOf<"gyro">>({
    ...base,
    type: among(["gyro"]),
    quaternion: object<EventOf<"gyro">["quaternion"]>({ x: number, y: number, z: number, w: number }),
    angularVelocity: nullable(object<{ x: number; y: number; z: number }>({ x: number, y: number, z: number })),
  }),
  battery: object<EventOf<"battery">>({ ...base, type: among(["battery"]), percent: number }),
  error: object<EventOf<"error">>({
    ...base,
    type: among(["error"]),
    code: oneOf<EventOf<"error">["code"]>({
      "connection-failed": true,
      "command-failed": true,
      "unexpected-data": true,
    }),
    message,
  }),
};
const eventType = oneOf<DeviceEvent["type"]>(eventTypes);

/** `last` is the `seq` before it. */
function readEvent(item: unknown, path: string, last: number, report: Report): DeviceEvent | null {
  if (!isObject(item)) {
    report.problem(path, `must be an object, not ${describe(item)}`);
    return null;
  }
  const type = eventType(item.type, `${path}.type`, report);
  if (type === null) return null;
  const event: DeviceEvent = eventTypes[type](item, path, report);
  if (event.seq !== null && event.seq <= last) {
    report.problem(`${path}.seq`, `must be higher than in the event before, but ${event.seq} follows ${last}`);
  }
  return event;
}

const events: Check<DeviceEvent[]> = (value, path, report) => {
  if (!Array.isArray(value)) {
    report.problem(path, value === undefined ? "is missing" : `must be a list, not ${describe(value)}`);
    return [];
  }
  const good: DeviceEvent[] = [];
  let last = -1;
  // Not `forEach`, which skips holes.
  for (let index = 0; index < value.length; index++) {
    const inner = report.writing ? collect() : null;
    const event = readEvent(value[index], `${path}[${index}]`, last, inner ?? report);
    if (inner && inner.problems.length > 0) {
      report.changed(`${inner.problems[0]} The event was left out.`);
      continue;
    }
    inner?.changes.forEach(report.changed);
    if (!event) continue;
    good.push(event);
    last = event.seq ?? last;
  }
  return good;
};

const fields = object<CaptureFile>({
  format: among([CAPTURE_FORMAT]),
  version: leaf<typeof CAPTURE_VERSION>(String(CAPTURE_VERSION), (value) => value === CAPTURE_VERSION),
  app: object<CaptureFile["app"]>({ version: text, commit: nullIfWrong(text) }),
  clocks: object<CaptureFile["clocks"]>({
    host: object<CaptureFile["clocks"]["host"]>({ unit: among(["ms"]), source: among(["performance.now"]) }),
    device: object<CaptureFile["clocks"]["device"]>({ unit: among(["ms"]), source: among(["cube"]) }),
  }),
  startedAt: time,
  startedAtHostMs: number,
  endedAtHostMs: number,
  device: nullIfWrong(deviceInfo),
  label: nullIfWrong(text),
  expectedAlgorithm: nullIfWrong(text),
  notes: nullIfWrong(text),
  startState: nullIfWrong(cubeState),
  endState: nullIfWrong(cubeState),
  events,
});

const captureFile: Check<CaptureFile> = (value, path, report) => {
  const capture = fields(value, path, report);
  const { startedAtHostMs, endedAtHostMs } = capture;
  if (startedAtHostMs !== null && endedAtHostMs !== null && endedAtHostMs < startedAtHostMs) {
    report.problem("endedAtHostMs", 'is before "startedAtHostMs"');
  }
  return capture;
};
