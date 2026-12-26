// All captures here are synthetic, and so are the names and addresses.
import { describe, expect, test } from "vitest";
import { readCapture, writeCapture } from "../src/capture/file";
import type { CaptureFile } from "../src/capture/types";
import type { DeviceEvent } from "../src/device/types";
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
  const capture = JSON.parse(writeCapture(sample));
  change(capture);
  return readCapture(JSON.stringify(capture));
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
  expect(readCapture(writeCapture(capture))).toEqual({ ok: true, capture });
});

test("text the user typed survives, whatever is in it", () => {
  const label = 'quotes " \\ \n\u2028 </script> é 魔方 🧊 \ud800';
  expect(readCapture(writeCapture({ ...sample, label, notes: "" }))).toMatchObject({ capture: { label, notes: "" } });
});

test("an empty recording can be saved", () => {
  const capture = { ...withEvents(), device: null, startState: null, endState: null };
  expect(readCapture(writeCapture(capture))).toEqual({ ok: true, capture });
});

test("an exported file has no device name, hardware name or address", () => {
  // What a careless adapter could pass on, even though the types forbid it.
  const secrets = { deviceName: "GANi-FAKE", hardwareName: "GAN-HW-FAKE", deviceMAC: "AA:BB:CC:DD:EE:FF" };
  const leaky = JSON.parse(writeCapture(sample), (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value) ? { ...value, ...secrets } : value,
  ) as CaptureFile;
  leaky.events.push(
    { ...base, seq: 1000, type: "error", code: "connection-failed", message: "AA:BB:CC:DD:EE:FF timed out" },
    { ...base, seq: 1001, type: "error", code: "connection-failed", message: "aa-bb-cc-dd-ee-ff timed out" },
  );
  expect(JSON.stringify(leaky)).toContain("GANi-FAKE");
  const text = writeCapture(leaky);
  expect(text).not.toMatch(/FAKE|deviceName|hardwareName|MAC|AA.?BB.?CC/i);
  expect(text).toContain("[address removed] timed out");
  const keys = new Set<string>();
  JSON.parse(text, (key, value) => (keys.add(key), value));
  expect([...keys].filter((key) => /name|mac|address/i.test(key))).toEqual([]);
});

test("reading drops fields it does not know, so they cannot be passed on", () => {
  const result = readChanged((capture) => {
    capture.deviceName = "GANi-FAKE";
    capture.events[0].hardwareName = "GAN-HW-FAKE";
  });
  expect(result).toEqual({ ok: true, capture: sample });
});

describe("files that must load", () => {
  test("a recorded event may hold impossible facelets", () => {
    const bad: DeviceEvent = { ...base, seq: 1, type: "facelets", facelets: "nonsense", source: "device", deviceSerial: 9 };
    expect(readCapture(writeCapture(withEvents(bad)))).toMatchObject({ ok: true, capture: { events: [bad] } });
  });

  test("times may go backwards, seq may have gaps, and serials may have 16 bits", () => {
    const events = [1000, 1200, 1100].map((hostReceivedMs, i): DeviceEvent => {
      return { type: "move", seq: 40 + i * 3, hostReceivedMs, deviceMs: null, move: "U", hostMoveMs: null, deviceSerial: 65535 };
    });
    expect(readCapture(writeCapture(withEvents(...events)))).toMatchObject({ ok: true, capture: { events } });
  });
});

describe("files that must be refused", () => {
  test.each(["", "{", "not json", writeCapture(sample).slice(0, 500), "[".repeat(200_000)])("broken JSON %#", (text) => {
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
    const text = writeCapture(small);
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
  const text = writeCapture(capture);
  await expect(text).toMatchFileSnapshot(`fixtures/synthetic/${name}.json`);
  expect(readCapture(text)).toEqual({ ok: true, capture });
  expect(capture.label).toMatch(/^Synthetic/);
  expect(capture.notes).toMatch(/^SYNTHETIC/);
  expect(capture.startState).not.toBeNull();
  expect(capture.endState).not.toBeNull();
});
