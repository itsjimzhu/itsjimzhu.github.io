// All captures here are synthetic, and so are the names and addresses.
import { describe, expect, test } from "vitest";
import { readCapture, writeCapture } from "../src/capture/file";
import type { CaptureCubeState, CaptureFile } from "../src/capture/types";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import type { QuarterTurn } from "../src/cube/moves";
import type {
  ConnectionEvent,
  ConnectionStatus,
  DeviceEvent,
  DeviceInfo,
  DeviceKind,
  ErrorEvent,
  FaceletsEvent,
} from "../src/device/types";
import { record, syntheticCaptures } from "./synthetic-captures";

const details = { label: null, expectedAlgorithm: null, notes: null };
const base = { hostReceivedMs: 5200, deviceMs: null };

const gyro = {
  intervalMs: 20,
  sample: () => ({ quaternion: { x: 0.1, y: -0.2, z: 0.3, w: 0.9 }, angularVelocity: { x: 1.5, y: 0, z: -2 } }),
};

const sample = await record(details, { batteryPercent: 80, gyro }, async ({ device, turns }) => {
  await device.send("requestInfo");
  await device.send("requestBattery");
  turns("R U", 50);
  await device.send("requestFacelets");
  await device.disconnect();
  await device.connect();
  await device.send("requestFacelets");
});

/** Reads the sample after changing it, as someone editing the file might. */
function readChanged(change: (capture: any) => unknown) {
  const capture = JSON.parse(writeCapture(sample).text);
  change(capture);
  return readCapture(JSON.stringify(capture));
}

/** Saves a recording that has nothing wrong with it. */
function save(capture: CaptureFile): string {
  const { text, ...result } = writeCapture(capture);
  expect(result).toEqual({ loads: true, problems: [] });
  return text;
}

function problemsOf(change: (capture: any) => unknown): string {
  const result = readChanged(change);
  return result.ok ? "none" : result.problems.join("\n");
}

function connected(capture: any) {
  return capture.events.find((event: any) => event.status === "connected");
}

function withEvents(...events: DeviceEvent[]): CaptureFile {
  return { ...sample, events };
}

test("a capture with every kind of event reads back exactly", () => {
  const error: DeviceEvent = { ...base, seq: 999, type: "error", code: "command-failed", message: "No answer." };
  const capture = { ...sample, events: [...sample.events, error] };
  expect(new Set(capture.events.map((event) => event.type)).size).toBe(7);
  expect(readCapture(save(capture))).toEqual({ ok: true, capture });
});

test("text the user typed survives, whatever is in it", () => {
  const label = 'quotes " \\ \n\u2028 </script> é 魔方 🧊 \ud800';
  expect(readCapture(save({ ...sample, label, notes: "" }))).toMatchObject({ capture: { label, notes: "" } });
});

test("an empty recording can be saved", () => {
  const capture = { ...withEvents(), device: null, startState: null, endState: null };
  expect(readCapture(save(capture))).toEqual({ ok: true, capture });
});

const ADDRESS = "AA:BB:CC:DD:EE:FF";

/** Adds an event of any shape, as a careless adapter could. */
function withEvent(event: object): CaptureFile {
  return withEvents({ ...base, seq: 1, ...event } as DeviceEvent);
}

function savedMessage(message: string): string {
  const { text, loads } = writeCapture(withEvent({ type: "error", code: "unexpected-data", message }));
  expect(loads).toBe(true);
  return JSON.parse(text).events[0].message;
}

describe("an exported file has no names or addresses where the app could put them by mistake", () => {
  test("fields that are not in the format are dropped, at every level", () => {
    // What a careless adapter could pass on, even though the types forbid it.
    const secrets = { deviceName: "GANi-FAKE", hardwareName: "GAN-HW-FAKE", deviceMAC: ADDRESS };
    const leaky = JSON.parse(save(sample), (_key, value) =>
      value && typeof value === "object" && !Array.isArray(value) ? { ...value, ...secrets } : value,
    ) as CaptureFile;
    expect(JSON.stringify(leaky)).toContain("GANi-FAKE");
    const text = save(leaky);
    expect(text).toBe(save(sample));
    const keys = new Set<string>();
    JSON.parse(text, (key, value) => (keys.add(key), value));
    expect([...keys].filter((key) => /name|mac|address/i.test(key))).toEqual([]);
  });

  const info = sample.device!;
  const wrong = [ADDRESS, "aabbccddeeff", "aa-bb-cc-dd-ee-ff", "GANi-FAKE", "1.2 GANi-FAKE", ""];

  test.each(["protocol", "hardwareVersion", "softwareVersion"])("%s is left empty if it looks wrong", (field) => {
    for (const value of wrong) {
      const event = { ...base, seq: 1, type: "info", info: { ...info, [field]: value } } as DeviceEvent;
      const { text, loads, problems } = writeCapture({ ...withEvents(event), device: { ...info, [field]: value } });
      expect(loads).toBe(true);
      expect(problems).toEqual([
        `"device.${field}" was left empty, because it could hold a name or address.`,
        `Event 1: "info.${field}" was left empty, because it could hold a name or address.`,
      ]);
      expect(text).not.toMatch(/FAKE|aa.?bb.?cc/i);
      expect(readCapture(text)).toMatchObject({ capture: { device: info, events: [{ info }] } });
    }
  });

  test("ordinary versions and protocols are kept", () => {
    for (const protocol of ["gan-gen2", "gan-gen4", "moyu32", "giiker"]) {
      const device = { ...info, protocol, hardwareVersion: "1.12", softwareVersion: "255.0.3" };
      expect(readCapture(save({ ...sample, device }))).toMatchObject({ capture: { device } });
    }
  });

  test("facelets with other text are not saved, or repeated in the problem", () => {
    const { text, loads, problems } = writeCapture({
      ...withEvent({ type: "facelets", facelets: ADDRESS, source: "device", deviceSerial: 1 }),
      startState: { facelets: ADDRESS, source: "device", deviceSerial: 1 },
    });
    expect(loads).toBe(true);
    expect(problems).toHaveLength(2);
    expect(text + problems.join()).not.toContain("AA:BB");
    expect(JSON.parse(text)).toMatchObject({ startState: null, events: [] });
  });

  test.each([
    "AA:BB:CC:DD:EE:FF",
    "aa-bb-cc-dd-ee-ff",
    "AA_BB_CC_DD_EE_FF",
    "AA BB CC DD EE FF",
    "AA, BB, CC, DD, EE, FF",
    "AABB.CCDD.EEFF",
    "aabbccddeeff",
    "0xAABBCCDDEEFF",
    "GAN_AA:BB:CC:DD:EE:FF",
    "GANAABBCCDDEEFF",
    "MACAABBCCDDEEFF",
    "12:34:56:78:90:12",
  ])("the address %s is taken out of an error message", (address) => {
    const saved = savedMessage(`Cube (${address}) timed out`);
    expect(saved).toMatch(/^Cube \(.*\[address removed\]\) timed out$/);
    expect(saved).not.toMatch(/bb.?cc|34.?56/i);
  });

  test("taking an address out is reported", () => {
    const capture = withEvent({ type: "error", code: "command-failed", message: `${ADDRESS} timed out` });
    expect(writeCapture(capture).problems).toEqual([
      'Event 1: "message" held what looks like an address, which was removed.',
    ]);
  });

  test.each([
    "at time 202612270930",
    "at 2026-12-27T09:30:00.000Z",
    "at 2026-12-27-09-30-00",
    "on 26-12-27 09:30:00",
    "after 1.2345678901234e-7 ms",
    "0.123456789012345",
    "got 10 20 30 40 50 60 bytes",
    "got 10, 20, 30, 40, 50, 60",
    "1234.5678.9012",
    "No answer. Added a decade of bad data.",
  ])("the message %j is unchanged", (message) => {
    expect(savedMessage(message)).toBe(message);
  });
});

test("reading drops fields it does not know, so they cannot be passed on", () => {
  const result = readChanged((capture) => {
    capture.deviceName = "GANi-FAKE";
    capture.events[0].hardwareName = "GAN-HW-FAKE";
  });
  expect(result).toEqual({ ok: true, capture: sample });
});

describe("files that must load", () => {
  test.each(["U", "U".repeat(54)])("a recorded event may hold impossible facelets: %s", (facelets) => {
    const capture = withEvent({ type: "facelets", facelets, source: "device", deviceSerial: 9 });
    expect(readCapture(save(capture))).toEqual({ ok: true, capture });
  });

  test("a start time may leave out the fractions of a second", () => {
    const capture = { ...sample, startedAt: "2026-01-31T09:30:00Z" };
    expect(readCapture(save(capture))).toEqual({ ok: true, capture });
  });

  test("times may go backwards, seq may have gaps, and serials may have 16 bits", () => {
    const events = [1000, 1200, 1100].map((hostReceivedMs, i): DeviceEvent => {
      return { type: "move", seq: 40 + i * 3, hostReceivedMs, deviceMs: null, move: "U", hostMoveMs: null, deviceSerial: 65535 };
    });
    expect(readCapture(save(withEvents(...events)))).toMatchObject({ ok: true, capture: { events } });
  });
});

/**
 * Every value the contract allows, for each field with a fixed list. `Record` stops
 * `npm run build` when the contract gains one, until it is added here and so tested.
 */
describe("every value the contract allows loads, whichever device made it", () => {
  const values = <T extends string>(all: Record<T, true>) => Object.keys(all) as T[];
  const kinds = values<DeviceKind>({ bluetooth: true, simulated: true, replay: true });
  const statuses = values<ConnectionStatus>({ disconnected: true, connecting: true, connected: true });
  const reasons = values<NonNullable<ConnectionEvent["reason"]>>({
    requested: true,
    lost: true,
    cancelled: true,
    failed: true,
  });
  const sources = values<FaceletsEvent["source"]>({ device: true, accumulated: true, unknown: true });
  const stateSources = values<CaptureCubeState["source"]>({ device: true, accumulated: true });
  const codes = values<ErrorEvent["code"]>({ "connection-failed": true, "command-failed": true, "unexpected-data": true });
  const moves = values<QuarterTurn>({
    U: true, "U'": true, R: true, "R'": true, F: true, "F'": true,
    D: true, "D'": true, L: true, "L'": true, B: true, "B'": true,
  });
  const infoOf = (kind: DeviceKind, yes: boolean): DeviceInfo => ({
    kind,
    protocol: "gan-gen4",
    hardwareVersion: "1.2",
    softwareVersion: "3.4",
    capabilities: {
      gyro: yes,
      battery: yes,
      commands: { requestFacelets: yes, requestBattery: yes, requestInfo: yes },
    },
  });
  const infos = kinds.flatMap((kind) => [infoOf(kind, true), infoOf(kind, false)]);

  type Body<E = DeviceEvent> = E extends DeviceEvent ? Omit<E, "seq" | "hostReceivedMs" | "deviceMs"> : never;
  const bodies: { [T in DeviceEvent["type"]]: Extract<Body, { type: T }>[] } = {
    connection: statuses.flatMap((status): Extract<Body, { type: "connection" }>[] => {
      if (status === "connected") return infos.map((info) => ({ type: "connection", status, info, reason: null }));
      if (status === "connecting") return [{ type: "connection", status, info: null, reason: null }];
      return reasons.map((reason) => ({ type: "connection", status, info: null, reason }));
    }),
    info: infos.map((info) => ({ type: "info", info })),
    move: moves.flatMap((move) => [
      { type: "move", move, hostMoveMs: 5199.5, deviceSerial: 65535 },
      { type: "move", move, hostMoveMs: null, deviceSerial: null },
    ]),
    facelets: sources.flatMap((source) => [
      { type: "facelets", facelets: SOLVED_FACELETS, source, deviceSerial: 300 },
      { type: "facelets", facelets: SOLVED_FACELETS, source, deviceSerial: null },
    ]),
    gyro: [
      { type: "gyro", quaternion: { x: -0.5, y: 0.5, z: 0, w: 1 }, angularVelocity: { x: -3, y: 0, z: 7 } },
      { type: "gyro", quaternion: { x: 0, y: 0, z: 0, w: 1 }, angularVelocity: null },
    ],
    battery: [0, 100].map((percent) => ({ type: "battery", percent })),
    error: codes.map((code) => ({ type: "error", code, message: "Synthetic problem." })),
  };

  test.each(Object.entries(bodies))("in %s events", (_type, list) => {
    const events = list.flatMap((body, i) => [
      { ...base, seq: i * 2, ...body } as DeviceEvent,
      { ...base, deviceMs: 12.5, seq: i * 2 + 1, ...body } as DeviceEvent,
    ]);
    const capture = withEvents(...events);
    expect(readCapture(save(capture))).toEqual({ ok: true, capture });
  });

  test("in the device and the states", () => {
    for (const device of infos) {
      for (const source of stateSources) {
        const state = { facelets: SOLVED_FACELETS, source, deviceSerial: 255 };
        const capture = { ...sample, device, startState: state, endState: { ...state, deviceSerial: null } };
        expect(readCapture(save(capture))).toEqual({ ok: true, capture });
      }
    }
  });
});

describe("one bad value never costs the recording", () => {
  const good = Array.from({ length: 1000 }, (_, seq): DeviceEvent => ({ ...base, seq, type: "battery", percent: 50 }));
  const still = { x: 0, y: 0, z: 0, w: 1 };

  test.each<[string, object, string]>([
    ["NaN in a rotation", { type: "gyro", quaternion: { ...still, x: NaN }, angularVelocity: null }, '"quaternion.x" must be a number, not NaN.'],
    ["NaN in a battery level", { type: "battery", percent: NaN }, '"percent" must be a number, not NaN.'],
    ["infinity", { type: "battery", percent: 5, hostReceivedMs: Infinity }, '"hostReceivedMs" must be a number, not Infinity.'],
    ["NaN in a device time", { type: "battery", percent: 5, deviceMs: NaN }, '"deviceMs" must be a number, not NaN.'],
    ["NaN in seq", { type: "battery", percent: 5, seq: NaN }, '"seq" must be a whole number, 0 or above, not NaN.'],
    ["seq repeated", { type: "battery", percent: 5, seq: 999 }, '"seq" must be higher than in the event before, but 999 follows 999.'],
    ["an unknown move", { type: "move", move: "M", hostMoveMs: 1, deviceSerial: 1 }, '"move" must be one of'],
    ["a snapshot without a serial", { type: "facelets", facelets: SOLVED_FACELETS, source: "device" }, '"deviceSerial" is missing.'],
    ["an unknown type", { type: "temperature", degrees: 3 }, '"type" must be one of'],
  ])("%s: that event is left out and the rest loads", (_name, bad, problem) => {
    const after = { ...good[0], seq: 1001 };
    const capture = withEvents(...good, { ...base, seq: 1000, ...bad } as DeviceEvent, after);
    const { text, loads, problems } = writeCapture(capture);
    expect(loads).toBe(true);
    expect(problems).toEqual([expect.stringContaining(`Event 1001: ${problem}`)]);
    expect(problems[0]).toMatch(/\. The event was left out\.$/);
    expect(readCapture(text)).toEqual({ ok: true, capture: withEvents(...good, after) });
    expect(capture.events).toHaveLength(1002);
  });

  const turn = { ...base, type: "move", move: "R", hostMoveMs: 5199, deviceMs: 12, deviceSerial: 7 };
  test.each<[string, object, string[]]>([
    ["NaN in the device time", { deviceMs: NaN }, ['"deviceMs" must be a number, not NaN.']],
    ["a missing device time", { deviceMs: undefined }, ['"deviceMs" is missing.']],
    ["an infinite serial", { deviceSerial: Infinity }, ['"deviceSerial" must be a whole number, not Infinity.']],
    ["a missing serial", { deviceSerial: undefined }, ['"deviceSerial" is missing.']],
    ["both", { deviceMs: "x", deviceSerial: 1.5 }, ['"deviceMs" must be a number, not "x".', '"deviceSerial" must be a whole number, not 1.5.']],
  ])("a move is kept, with null there: %s", (_name, bad, wrong) => {
    const move = { ...turn, seq: 1000 };
    const capture = withEvents(...good, { ...move, ...bad } as DeviceEvent);
    const { text, loads, problems } = writeCapture(capture);
    expect(loads).toBe(true);
    expect(problems).toEqual(wrong.map((problem) => `Event 1001: ${problem} It was left empty.`));
    const nulls = Object.fromEntries(Object.keys(bad).map((key) => [key, null]));
    expect(readCapture(text)).toEqual({ ok: true, capture: withEvents(...good, { ...move, ...nulls } as DeviceEvent) });
  });

  test("a move that is wrong in another way is still left out, with one reason", () => {
    const { text, problems } = writeCapture(withEvent({ ...turn, move: "M", deviceSerial: NaN }));
    expect(problems).toEqual([expect.stringMatching(/^Event 1: "move" must be one of .* The event was left out\.$/)]);
    expect(JSON.parse(text).events).toEqual([]);
  });

  test("reading still refuses a wrong serial or time in a move", () => {
    for (const bad of [{ deviceMs: "x" }, { deviceSerial: 1.5 }]) {
      const { text } = writeCapture(withEvent(turn));
      const file = JSON.parse(text);
      Object.assign(file.events[0], bad);
      expect(readCapture(JSON.stringify(file)).ok).toBe(false);
    }
  });

  test("something that is not an event, or a hole in the list, is left out", () => {
    const events = [good[0], null, 5, , good[1]] as DeviceEvent[];
    const { text, loads, problems } = writeCapture({ ...sample, events });
    expect({ loads, count: problems.length }).toEqual({ loads: true, count: 3 });
    expect(readCapture(text)).toMatchObject({ capture: { events: [good[0], good[1]] } });
  });

  test("a bad event with a high seq does not cost the ones after it", () => {
    const bad = { ...good[0], seq: 900, percent: NaN } as DeviceEvent;
    const { text } = writeCapture(withEvents(good[0], bad, good[1], good[2]));
    expect(readCapture(text)).toMatchObject({ capture: { events: [good[0], good[1], good[2]] } });
  });

  const state = { facelets: SOLVED_FACELETS, source: "device", deviceSerial: 1 };
  test.each<[string, unknown]>([
    ["device", { ...sample.device, kind: "other" }],
    ["device", undefined],
    ["label", 5],
    ["expectedAlgorithm", {}],
    ["notes", undefined],
    ["startState", { ...state, facelets: "UUU" }],
    // Not just the serial: null there would claim that the cube gives none.
    ["startState", { ...state, deviceSerial: 256 }],
    ["endState", { ...state, source: "unknown" }],
  ])("%s is saved as null if it is wrong, case %#", (field, wrong) => {
    const { text, loads, problems } = writeCapture({ ...sample, [field]: wrong });
    expect(loads).toBe(true);
    expect(problems).toEqual([expect.stringContaining(`"${field}" was left empty. "${field}`)]);
    expect(readCapture(text)).toEqual({ ok: true, capture: { ...sample, [field]: null } });
  });

  test("the commit can be null too", () => {
    const { text, loads } = writeCapture({ ...sample, app: { version: "1", commit: 5 as never } });
    expect({ loads, app: JSON.parse(text).app }).toEqual({ loads: true, app: { version: "1", commit: null } });
  });

  test("if the file still cannot load, it says so first, and still holds the events", () => {
    const many = good.map((event) => ({ ...event, percent: NaN }) as DeviceEvent);
    const capture = { ...sample, startedAt: "yesterday", endedAtHostMs: NaN, events: [...many, { ...good[0], seq: 2000 }] };
    const { text, loads, problems } = writeCapture(capture);
    expect(loads).toBe(false);
    expect(problems.slice(0, 2)).toEqual([
      expect.stringContaining('"startedAt" must be a UTC time'),
      '"endedAtHostMs" must be a number, not NaN.',
    ]);
    expect(problems).toHaveLength(2 + 10 + 1);
    expect(problems.at(-1)).toBe("There are 990 more problems.");
    expect(readCapture(text).ok).toBe(false);
    expect(JSON.parse(text).events).toHaveLength(1);
  });
});

describe("files that must be refused", () => {
  test("facelets with other letters, without repeating them", () => {
    const problems = problemsOf((c) => (c.events.find((e: any) => e.type === "facelets").facelets = "GANi-FAKE"));
    expect(problems).toContain('"facelets" must hold only the letters U, R, F, D, L and B.');
    expect(problems).not.toContain("FAKE");
  });

  test.each(["", "{", "not json", writeCapture(sample).text.slice(0, 500), "[".repeat(200_000)])("broken JSON %#", (text) => {
    expect(readCapture(text)).toEqual({ ok: false, problems: [expect.stringContaining("not valid JSON")] });
  });

  test.each(["null", "[]", "3", '"text"', "{}", '{"format":"other","version":1}'])("another format: %s", (text) => {
    expect(readCapture(text)).toEqual({ ok: false, problems: [expect.stringContaining("not a cube recording")] });
  });

  test.each([2, 0, "1", null, undefined])("unknown version %s", (version) => {
    const problems = problemsOf((capture) => {
      capture.version = version;
      delete capture.events;
    });
    expect(problems).toMatch(/version/);
    expect(problems).not.toMatch(/events/);
  });

  test("every missing field is named", () => {
    for (const key of Object.keys(sample)) {
      if (key === "format" || key === "version") continue;
      expect(problemsOf((capture) => delete capture[key])).toContain(`"${key}" is missing`);
    }
    for (const [index, event] of sample.events.entries()) {
      for (const key of Object.keys(event)) {
        const problems = problemsOf((capture) => delete capture.events[index][key]);
        expect(problems).toContain(`Event ${index + 1}: "${key}" is missing`);
      }
    }
    expect(problemsOf((capture) => delete capture.device.capabilities.commands.requestInfo)).toBe(
      '"device.capabilities.commands.requestInfo" is missing.',
    );
  });

  test("no wrong value anywhere is accepted or causes a crash", () => {
    /** Every place in the file that holds a value, as a list of keys. */
    const paths = (value: unknown, path: string[] = []): string[][] => [
      ...(path.length > 0 ? [path] : []),
      ...(value && typeof value === "object"
        ? Object.entries(value).flatMap(([key, inner]) => paths(inner, [...path, key]))
        : []),
    ];
    const accepted = new Set<string>();
    const small = { ...sample, events: sample.events.filter((e, i, all) => all.findIndex((x) => x.type === e.type) === i) };
    const text = save(small);
    const all = paths(JSON.parse(text));
    expect(all.length).toBeGreaterThan(80);
    for (const path of all) {
      // No field in the format is a list of lists, so [[]] is wrong everywhere.
      for (const wrong of [[[]], { a: 1 }, true, "wrong", 1.5, null]) {
        const capture = JSON.parse(text);
        const holder = path.slice(0, -1).reduce((value, key) => value[key], capture);
        const old = holder[path.at(-1)!];
        holder[path.at(-1)!] = wrong;
        const result = readCapture(JSON.stringify(capture));
        // Whatever is wrong, saving tells the truth about whether the file loads.
        const written = writeCapture(capture);
        // Without a list of events at all, an empty file loads, but `loads` rightly says no.
        if (path.join() === "events" && !Array.isArray(wrong)) expect(written.loads).toBe(false);
        else expect(readCapture(written.text).ok).toBe(written.loads);
        if (!result.ok) expect(written.problems).not.toEqual([]);
        if (path[0] === "events" && path.length > 1) expect(written.loads).toBe(true);
        if (!result.ok) expect(result.problems.join()).not.toBe("");
        const sameType = old !== null && wrong !== null && typeof old === typeof wrong && !Array.isArray(wrong);
        if (result.ok && !sameType && old !== wrong) accepted.add(path.at(-1)!);
      }
    }
    // Exactly the fields that may be null.
    expect([...accepted].sort()).toEqual([
      "angularVelocity",
      "commit",
      "device",
      "deviceMs",
      "deviceSerial",
      "endState",
      "expectedAlgorithm",
      "hardwareVersion",
      "hostMoveMs",
      "label",
      "notes",
      "protocol",
      "softwareVersion",
      "startState",
    ]);
  });

  test.each<[string, (capture: any) => unknown, string]>([
    ["seq repeated", (c) => (c.events[2].seq = c.events[1].seq), 'Event 3: "seq" must be higher than in the event before'],
    ["seq falling", (c) => c.events.reverse(), 'Event 2: "seq" must be higher'],
    ["events not a list", (c) => (c.events = {}), '"events" must be a list, not an object.'],
    ["event not an object", (c) => (c.events[0] = 5), "Event 1 must be an object, not 5."],
    ["event type", (c) => (c.events[0].type = "spin"), 'Event 1: "type" must be one of'],
    ["inherited event type", (c) => (c.events[0].type = "constructor"), 'Event 1: "type" must be one of'],
    ["half turn", (c) => (c.events.find((e: any) => e.type === "move").move = "R2"), '"move" must be one of'],
    ["number as text", (c) => (c.startedAtHostMs = "5"), '"startedAtHostMs" must be a number, not "5".'],
    ["huge number", (c) => (c.endedAtHostMs = 1e300), '"endedAtHostMs" must be a number'],
    ["date", (c) => (c.startedAt = "yesterday"), '"startedAt" must be a UTC time'],
    ["impossible date", (c) => (c.startedAt = "2026-13-31T09:30:00.000Z"), '"startedAt" must be a UTC time'],
    ["ends before it starts", (c) => (c.endedAtHostMs = 1), '"endedAtHostMs" is before "startedAtHostMs"'],
    ["other clock", (c) => (c.clocks.host.unit = "s"), '"clocks.host.unit" must be "ms", not "s".'],
    ["start serial", (c) => (c.startState.deviceSerial = 256), '"startState.deviceSerial" must be a whole number from 0 to 255'],
    ["start facelets", (c) => (c.startState.facelets = "UUU"), '"startState.facelets" is not a possible cube. Expected 54 stickers, got 3.'],
    ["twisted end", (c) => (c.endState = { ...c.startState, facelets: "UUUUUUUUFUFRRRRRRRRRFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB" }), '"endState.facelets" is not a possible cube.'],
    ["connected without info", (c) => (connected(c).info = null), '"info" must be an object, not null'],
    ["reason when connected", (c) => (connected(c).reason = "lost"), '"reason" must be null'],
  ])("%s", (_name, change, message) => {
    expect(problemsOf(change)).toContain(message);
  });

  test("a file with many problems lists the first few and counts the rest", () => {
    const result = readChanged((capture) => {
      for (const event of capture.events) event.hostReceivedMs = "x".repeat(10_000);
    });
    if (result.ok) throw new Error("It should be refused.");
    expect(result.problems).toHaveLength(11);
    expect(result.problems[10]).toBe(`There are ${sample.events.length - 10} more problems.`);
    expect(Math.max(...result.problems.map((problem) => problem.length))).toBeLessThan(200);
  });
});

test.each(Object.entries(syntheticCaptures))("fixture %s is what the simulated cube makes", async (name, make) => {
  const capture = await make();
  const text = save(capture);
  await expect(text).toMatchFileSnapshot(`fixtures/synthetic/${name}.json`);
  expect(readCapture(text)).toEqual({ ok: true, capture });
  expect(capture.label).toMatch(/^Synthetic/);
  expect(capture.notes).toMatch(/^SYNTHETIC/);
  expect(capture.startState).not.toBeNull();
  expect(capture.endState).not.toBeNull();
});
