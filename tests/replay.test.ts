// All captures here are synthetic.
import { afterEach, describe, expect, test, vi } from "vitest";
import { readCapture, writeCapture } from "../src/capture/file";
import { captureState } from "../src/capture/recorder";
import { CaptureReplay } from "../src/capture/replay";
import { REPLAY_SPEEDS, type CaptureFile, type Playback } from "../src/capture/types";
import { loadCube } from "../src/cube/state";
import { startTracking, track } from "../src/device/tracker";
import type { DeviceEvent } from "../src/device/types";
import { FakeClock } from "./fake-clock";
import { syntheticCaptures } from "./synthetic-captures";

const cube = await loadCube();
const template = await syntheticCaptures["synthetic-moves"]();

afterEach(() => void vi.unstubAllGlobals());

/** A recording that starts at 1000, with battery events received at these times. */
function captureAt(times: number[], endedAtHostMs: number): CaptureFile {
  const events = times.map((hostReceivedMs, i): DeviceEvent => {
    return { type: "battery", seq: i + 7, hostReceivedMs, deviceMs: null, percent: i };
  });
  return { ...template, startedAtHostMs: 1000, endedAtHostMs, startState: null, endState: null, events };
}

async function open(capture: CaptureFile) {
  // The clock has nothing to do with the recorded times.
  const clock = new FakeClock(777_777);
  const device = new CaptureReplay(capture, clock);
  const seen: DeviceEvent[] = [];
  device.subscribe((event) => seen.push(event));
  await device.connect();
  return { clock, device, seen };
}

describe("record, save, load and replay", () => {
  for (const [name, make] of Object.entries(syntheticCaptures)) {
    for (const speed of REPLAY_SPEEDS) {
      test(`${name} at speed ${speed}, with pauses, gives the same events and end state`, async () => {
        const recorded = await make();
        const file = readCapture(writeCapture(recorded).text);
        if (!file.ok) throw new Error(file.problems.join());
        const { clock, device, seen } = await open(file.capture);
        let tracking = startTracking(cube, file.capture);
        device.subscribe((event) => (tracking = track(tracking, event)));
        device.setSpeed(speed);
        for (let step = 0; device.playback.status !== "finished"; step++) {
          if (step > 10_000) throw new Error("The replay never finished.");
          device.play();
          clock.advance(1 + ((step * 37) % 90));
          device.pause();
          clock.advance(1000);
        }
        expect(seen).toEqual(recorded.events);
        expect(captureState(tracking)).toEqual(recorded.endState);
        expect(clock.waiting).toBe(0);
      });
    }
  }
});

describe("pacing", () => {
  test.each(REPLAY_SPEEDS)("at speed %s, events come when they are due", async (speed) => {
    const { clock, device } = await open(captureAt([1000, 1250, 1500, 4000], 5000));
    const times: number[] = [];
    device.subscribe(() => times.push(clock.now() - 777_777));
    device.setSpeed(speed);
    device.play();
    clock.advance(4000 / speed - 1);
    expect(device.playback.status).toBe("playing");
    clock.advance(1);
    expect(times).toEqual([0, 250, 500, 3000].map((ms) => ms / speed));
    expect(device.playback).toMatchObject({ status: "finished", position: 4, positionMs: 4000, durationMs: 4000 });
  });

  test("times that go backwards or start early use the highest time so far", async () => {
    const { clock, device, seen } = await open(captureAt([900, 1300, 1200, 1400], 1000));
    expect(device.playback).toMatchObject({ durationMs: 400, eventCount: 4 });
    device.play();
    expect(seen).toHaveLength(1);
    clock.advance(299);
    expect(seen).toHaveLength(1);
    clock.advance(1);
    expect(seen.map((event) => event.seq)).toEqual([7, 8, 9]);
    clock.advance(100);
    expect(device.playback.status).toBe("finished");
    expect(seen).toHaveLength(4);
  });

  test("the end is the highest time, even if the last event has a lower one", async () => {
    const { device } = await open(captureAt([1300, 1200], 1000));
    expect(device.playback.durationMs).toBe(300);
  });

  test("it asks for whole milliseconds, because browsers cut off fractions and would wake it too early", async () => {
    const { clock, device, seen } = await open(captureAt([1003, 1017], 1020));
    const delays: number[] = [];
    const { setTimeout } = clock;
    clock.setTimeout = (callback, delayMs) => {
      delays.push(delayMs);
      return setTimeout(callback, delayMs);
    };
    device.setSpeed(10);
    device.play();
    clock.advance(10);
    expect(seen).toHaveLength(2);
    expect(delays).toEqual([1, 1]);
  });

  test("changing speed keeps the position, and pausing stops time", async () => {
    const { clock, device, seen } = await open(captureAt([2000], 3000));
    device.play();
    clock.advance(500);
    device.setSpeed(5);
    clock.advance(50);
    device.pause();
    expect(device.playback).toMatchObject({ status: "paused", positionMs: 750, speed: 5 });
    clock.advance(10_000);
    device.setSpeed(0.5);
    device.play();
    clock.advance(499);
    expect(seen).toHaveLength(0);
    clock.advance(1);
    expect(seen).toHaveLength(1);
  });

  test("changing speed takes effect at once, not at the next update", async () => {
    const { clock, device, seen } = await open(captureAt([1090], 2000));
    device.play();
    clock.advance(10);
    device.setSpeed(10);
    clock.advance(7);
    expect(seen).toHaveLength(0);
    clock.advance(1);
    expect(seen).toHaveLength(1);
  });

  test("the position moves between events, and never goes backwards or past the next event", async () => {
    const { clock, device, seen } = await open(captureAt([5000], 9000));
    const positions: Playback[] = [];
    device.subscribePlayback(() => positions.push(device.playback));
    device.play();
    clock.advance(2000);
    expect(positions.length).toBeGreaterThan(10);
    expect(device.playback.positionMs).toBeGreaterThan(1800);
    clock.stall(3000);
    device.pause();
    expect(device.playback).toMatchObject({ position: 0, positionMs: 4000 });
    device.play();
    expect(seen).toHaveLength(1);
    clock.stall(-500);
    device.pause();
    expect(device.playback.positionMs).toBe(4000);
    const times = positions.map((playback) => playback.positionMs);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  test("it does not finish with an event still to come, even if the clock slips back at the end", async () => {
    const { clock, device, seen } = await open(captureAt([2000, 2000], 2000));
    const stop = device.subscribe(() => device.pause());
    device.play();
    clock.advance(1000);
    stop();
    const stopSlipping = device.subscribePlayback(() => {
      stopSlipping();
      clock.stall(-1);
    });
    device.play();
    expect(device.playback).toMatchObject({ status: "playing", position: 1 });
    clock.advance(1);
    expect(seen).toHaveLength(2);
    expect(device.playback.status).toBe("finished");
  });

  test("a stalled browser catches up in order", async () => {
    const { clock, device, seen } = await open(captureAt([1100, 1200, 1300, 9000], 9000));
    device.play();
    clock.stall(5000);
    clock.advance(0);
    expect(seen.map((event) => event.seq)).toEqual([7, 8, 9]);
    clock.advance(3000);
    expect(device.playback.status).toBe("finished");
  });
});

describe("listeners that act during delivery", () => {
  test("pausing takes effect at once, between events due together", async () => {
    const { clock, device, seen } = await open(captureAt([1100, 1100, 1100], 2000));
    const stop = device.subscribe(() => device.pause());
    device.play();
    clock.advance(500);
    expect(seen).toHaveLength(1);
    expect(device.playback).toMatchObject({ status: "paused", position: 1, positionMs: 100 });
    stop();
    device.play();
    expect(seen).toHaveLength(3);
    clock.advance(900);
    expect(device.playback.status).toBe("finished");
  });

  test("pausing during a late delivery gives the position of the event, not of the clock", async () => {
    const { clock, device, seen } = await open(captureAt([1100, 1200, 3000], 5000));
    device.subscribe(() => device.pause());
    device.play();
    clock.stall(1500);
    clock.advance(0);
    expect(seen).toHaveLength(1);
    expect(device.playback).toMatchObject({ status: "paused", position: 1, positionMs: 100 });
  });

  test("a playback listener hears of each event due together, and of each change once", async () => {
    const { device } = await open(captureAt([1000, 1000, 1000], 2000));
    const heard: Playback[] = [];
    device.subscribePlayback(() => heard.push(device.playback));
    device.subscribe((event) => {
      if (event.seq === 9) device.pause();
    });
    device.play();
    expect(heard.map(({ status, position }) => `${status} ${position}`)).toEqual([
      "playing 0",
      "playing 1",
      "playing 2",
      "paused 3",
    ]);
  });

  test("a playback listener is not called after another one unsubscribes it", async () => {
    const { device } = await open(captureAt([2000], 3000));
    let calls = 0;
    let stop = () => {};
    device.subscribePlayback(() => stop());
    stop = device.subscribePlayback(() => (calls += 1));
    device.play();
    expect(calls).toBe(0);
  });

  test("a playback listener can pause too, and no event slips through", async () => {
    const { clock, device, seen } = await open(captureAt([1000, 1000], 2000));
    const stop = device.subscribePlayback(() => {
      if (device.playback.status === "playing") device.pause();
    });
    device.play();
    clock.advance(5000);
    expect(seen).toHaveLength(0);
    stop();
    device.play();
    expect(seen).toHaveLength(2);
  });

  test("pausing and playing again inside a listener keeps the order for everyone", async () => {
    const { clock, device } = await open(captureAt([1100, 1100, 1200], 2000));
    device.subscribe(() => {
      device.pause();
      device.setSpeed(10);
      device.play();
    });
    const later: number[] = [];
    device.subscribe((event) => later.push(event.seq));
    device.play();
    clock.advance(2000);
    expect(later).toEqual([7, 8, 9]);
    expect(device.playback).toMatchObject({ status: "finished", speed: 10 });
  });

  test("pausing still works at once after a listener paused and played again", async () => {
    const { device, seen } = await open(captureAt([1000, 1000, 1000, 1000], 1000));
    device.subscribe(() => {
      device.pause();
      if (seen.length === 1) device.play();
    });
    device.play();
    expect(seen).toHaveLength(2);
    expect(device.playback).toMatchObject({ status: "paused", position: 2 });
  });

  test("disconnecting stops the events", async () => {
    const { clock, device, seen } = await open(captureAt([1100, 1100], 2000));
    device.subscribe(() => void device.disconnect());
    device.play();
    clock.advance(5000);
    expect(seen).toHaveLength(1);
    expect(device.playback.status).toBe("paused");
    expect(clock.waiting).toBe(0);
  });

  test("an error in a listener does not stop the replay", async () => {
    const thrown: unknown[] = [];
    vi.stubGlobal("queueMicrotask", (callback: () => void) => thrown.push(callback));
    const { clock, device, seen } = await open(captureAt([1100, 1200], 2000));
    device.subscribe(() => {
      throw new Error("listener broke");
    });
    device.play();
    clock.advance(5000);
    expect(seen).toHaveLength(2);
    expect(thrown).toHaveLength(2);
    expect(device.playback.status).toBe("finished");
  });
});

describe("the device contract", () => {
  test("connecting adds no events and starts paused", async () => {
    const { clock, device, seen } = await open(template);
    expect(device).toMatchObject({ kind: "replay", status: "connected", name: null });
    expect(device.info).toEqual(template.device);
    expect(device.playback).toEqual({
      status: "paused",
      speed: 1,
      position: 0,
      eventCount: template.events.length,
      positionMs: 0,
      durationMs: 800,
    });
    clock.advance(5000);
    expect(seen).toEqual([]);
    expect(await device.send("requestFacelets")).toEqual({ status: "unsupported" });
  });

  test("it plays once and cannot reconnect", async () => {
    const { clock, device, seen } = await open(template);
    await expect(device.connect()).rejects.toMatchObject({ name: "Error" });
    device.play();
    clock.advance(800);
    expect(device.playback.status).toBe("finished");
    const finished = device.playback;
    device.play();
    device.pause();
    expect(device.playback).toBe(finished);
    expect(seen).toHaveLength(template.events.length);
    await device.disconnect();
    await device.disconnect();
    expect(device).toMatchObject({ status: "disconnected", info: null });
    await expect(device.connect()).rejects.toThrow("cannot reconnect");
    device.play();
    expect(device.playback).toBe(finished);
  });

  test("before connecting, only the speed can change", async () => {
    const device = new CaptureReplay(template, new FakeClock());
    await expect(device.connect({ signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
    await device.disconnect();
    device.play();
    expect(device).toMatchObject({ status: "disconnected", info: null, playback: { status: "paused" } });
    const before = device.playback;
    device.setSpeed(1);
    expect(device.playback).toBe(before);
    device.setSpeed(2);
    expect(device.playback).not.toBe(before);
    await device.connect();
    expect(device.playback.speed).toBe(2);
  });

  test("info follows the recorded connection, while status stays the replay's own", async () => {
    const capture = await syntheticCaptures["synthetic-lost-moves"]();
    const { clock, device } = await open(capture);
    const infos: unknown[] = [];
    device.subscribe((event) => {
      expect(device.status).toBe("connected");
      if (event.type === "connection") infos.push(device.info);
    });
    device.play();
    clock.advance(5000);
    expect(infos).toEqual([null, null, capture.device]);
  });

  test("info follows a recorded info event", async () => {
    const info = { ...template.device!, hardwareVersion: "9.9" };
    const event: DeviceEvent = { type: "info", seq: 1, hostReceivedMs: 1000, deviceMs: null, info };
    const { device } = await open({ ...captureAt([], 2000), events: [event] });
    expect(device.info).toEqual(template.device);
    device.play();
    expect(device.info).toEqual(info);
  });

  test("an empty capture finishes", async () => {
    const { device } = await open(captureAt([], 1000));
    device.play();
    expect(device.playback).toMatchObject({ status: "finished", positionMs: 0, durationMs: 0 });
  });
});
