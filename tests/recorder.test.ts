// All events here are synthetic.
import { expect, test } from "vitest";
import { captureState, Recorder, type RecordingStart } from "../src/capture/recorder";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import { loadCube } from "../src/cube/state";
import { startTracking } from "../src/device/tracker";
import type { DeviceEvent } from "../src/device/types";

const start: RecordingStart = {
  app: { version: "0.0.1", commit: "abc123" },
  startedAt: new Date("2026-01-31T09:30:00.000Z"),
  startedAtHostMs: 1000,
  device: null,
  startState: { facelets: SOLVED_FACELETS, source: "device", deviceSerial: 7 },
};

function battery(seq: number, hostReceivedMs: number): DeviceEvent {
  return { type: "battery", seq, hostReceivedMs, deviceMs: null, percent: 50 };
}

test("a recording keeps events in order, with the details and the states it was given", () => {
  const recorder = new Recorder(start);
  const events = [battery(4, 1100), battery(5, 1300), battery(9, 1200)];
  for (const event of events) recorder.add(event);
  recorder.edit({ label: "one" });
  recorder.stop(1500, null);
  recorder.edit({ notes: "two" });
  expect(recorder.capture()).toEqual({
    format: "smart-cube-capture",
    version: 1,
    app: start.app,
    clocks: { host: { unit: "ms", source: "performance.now" }, device: { unit: "ms", source: "cube" } },
    startedAt: "2026-01-31T09:30:00.000Z",
    startedAtHostMs: 1000,
    endedAtHostMs: 1500,
    device: null,
    label: "one",
    expectedAlgorithm: null,
    notes: "two",
    startState: start.startState,
    endState: null,
    events,
  });
});

test("nothing is added after stopping, and stopping twice changes nothing", () => {
  const recorder = new Recorder(start);
  expect(() => recorder.capture()).toThrow("Stop the recording");
  recorder.add(battery(0, 1100));
  recorder.stop(1500, start.startState);
  recorder.add(battery(1, 1600));
  recorder.stop(1700, null);
  expect(recorder.capture()).toMatchObject({ endedAtHostMs: 1500, endState: start.startState });
  expect(recorder.eventCount).toBe(1);
});

test("the duration never goes backwards", () => {
  const recorder = new Recorder(start);
  expect(recorder.durationMs(900)).toBe(0);
  recorder.add(battery(0, 950));
  expect(recorder.durationMs(990)).toBe(0);
  recorder.add(battery(1, 1400));
  recorder.add(battery(2, 1200));
  expect(recorder.durationMs(1300)).toBe(400);
  expect(recorder.durationMs(1600)).toBe(600);
  recorder.stop(1700, null);
  expect(recorder.durationMs(9000)).toBe(700);
});

test("events from a second device object are refused, because the file could not be read back", () => {
  const recorder = new Recorder(start);
  recorder.add(battery(5, 1100));
  expect(() => recorder.add(battery(5, 1200))).toThrow("seq");
  expect(recorder.eventCount).toBe(1);
});

test("a state is saved only if the tracker is in sync", async () => {
  const cube = await loadCube();
  expect(captureState(startTracking(cube))).toBeNull();
  const synced = startTracking(cube, start);
  expect(captureState(synced)).toEqual(start.startState);
  expect(captureState({ ...synced, status: "lost" })).toBeNull();
});
