// The controller against the contract in src/app/types.ts. Every cube and address is synthetic.
import { describe, expect, test, vi } from "vitest";
import { CHECK_MS, hasUnsavedRecording, MAX_FILE_BYTES, PAUSE_MS, REMIND_MS } from "../src/app/lab";
import { MAC_KEY } from "../src/app/macStore";
import { EVENT_LOG_LIMIT, GYRO_LOG_LIMIT, STATE_REQUEST_TIMEOUT_MS, type LabState } from "../src/app/types";
import { readCapture } from "../src/capture/file";
import type { CaptureFile } from "../src/capture/types";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMoves, solvedState, toFacelets } from "../src/cube/state";
import type { FaceletsEvent } from "../src/device/types";
import { cube, fileOf, INFO, setUp, settle, type ScriptedCube } from "./lab-kit";

const MAC = "AA:BB:CC:DD:EE:01"; // synthetic
const OTHER = "AA:BB:CC:DD:EE:02"; // synthetic

const after = (...moves: QuarterTurn[]) => toFacelets(applyMoves(solvedState(cube), moves));
const snapshot = (device: ScriptedCube, deviceSerial: number, facelets = SOLVED_FACELETS, source: FaceletsEvent["source"] = "device") =>
  device.emit({ type: "facelets", facelets, source, deviceSerial });
const turn = (device: ScriptedCube, deviceSerial: number, move: QuarterTurn) =>
  device.emit({ type: "move", move, hostMoveMs: device.clock.now(), deviceSerial });
const gyro = (device: ScriptedCube) =>
  device.emit({ type: "gyro", quaternion: { x: 0, y: 0, z: 0, w: 1 }, angularVelocity: null });

/** A connected scripted cube, in sync. */
function synced(options?: Parameters<typeof setUp>[0]) {
  const kit = setUp(options);
  const device = kit.connect();
  snapshot(device, 0);
  return { ...kit, device };
}

const load = (text: string): CaptureFile => {
  const result = readCapture(text);
  if (!result.ok) throw new Error(result.problems.join());
  return result.capture;
};

/** Records a few turns of the simulated cube and returns the file. */
function recordFile(kit = setUp()) {
  kit.actions.startSimulatedCube();
  kit.actions.editRecording({ label: "Synthetic: four turns", expectedAlgorithm: "R U R' U'", notes: "odd" });
  kit.actions.startRecording();
  for (const move of ["R", "U", "R'", "U'"] as const) {
    kit.clock.advance(200);
    kit.actions.turnSimulatedCube(move);
  }
  kit.clock.advance(100);
  kit.actions.stopRecording();
  kit.actions.exportRecording();
  return kit.files.at(-1)!.text;
}

describe("state object", () => {
  test("starts empty, and stays the same object until something changes", () => {
    const { state, actions, seen } = setUp();
    const first = state();
    expect(first).toMatchObject({
      bluetoothSupported: true,
      macRemembered: false,
      connection: { kind: null, status: "disconnected", endReason: null },
      cube: { current: null, sync: "unknown", request: "idle", moveCount: 0 },
      recording: { status: "none" },
      replay: { status: "none", speed: 1 },
      message: null,
    });
    actions.dismissMessage();
    actions.disconnect();
    actions.stopRecording();
    actions.discardRecording();
    actions.exportRecording();
    actions.requestState();
    actions.turnSimulatedCube("R");
    actions.submitMac(MAC);
    actions.cancelMac();
    actions.playReplay();
    actions.pauseReplay();
    actions.restartReplay();
    actions.setReplaySpeed(5);
    actions.editRecording({ label: null });
    expect(state()).toBe(first);
    expect(seen).toEqual([]);
  });

  test("a gyro sample replaces only what the contract names, and is told at the next frame", () => {
    const { state, actions, device, seen, runFrame, clock } = synced();
    actions.startRecording();
    const before = state();
    const count = seen.length;
    clock.advance(20);
    const samples = [gyro(device), gyro(device)];
    expect(seen).toHaveLength(count);
    const now = state();
    expect(now.gyro).toBe(samples[1]);
    expect(now.log.gyro).toEqual(samples);
    expect(now.recording).toMatchObject({ eventCount: 2, durationMs: 20 });
    for (const key of ["connection", "cube", "replay", "message"] as const) expect(now[key]).toBe(before[key]);
    expect(now.log.events).toBe(before.log.events);
    runFrame();
    expect(seen).toHaveLength(count + 1);
    expect(seen.at(-1)).toBe(now);
  });

  test("other events are told at once, and nothing is changed in place", () => {
    const { state, device, seen, frames } = synced();
    const before = state();
    const copy = structuredClone(before);
    gyro(device);
    const count = seen.length;
    turn(device, 1, "R");
    expect(seen).toHaveLength(count + 1);
    expect(frames.size).toBe(0);
    expect(before).toEqual(copy);
    expect(state().connection).toBe(before.connection);
    expect(state().log.gyro).toHaveLength(1);
  });

  test("a snapshot that changes nothing keeps `cube.current`, and equal details keep `connection`", () => {
    const { state, device } = synced();
    const { cube: old, connection } = state();
    snapshot(device, 0);
    expect(state().cube.current).toBe(old.current);
    device.emit({ type: "info", info: structuredClone(INFO) });
    expect(state().connection).toBe(connection);
    device.emit({ type: "info", info: { ...INFO, softwareVersion: "1.2" } });
    expect(state().connection.info?.softwareVersion).toBe("1.2");
  });

  test("the logs keep the newest entries, up to their limits", () => {
    const { state, device } = synced();
    for (let i = 1; i <= EVENT_LOG_LIMIT + 20; i++) turn(device, i & 255, "U");
    for (let i = 0; i < GYRO_LOG_LIMIT + 20; i++) gyro(device);
    const { events, gyro: samples } = state().log;
    expect([events.length, samples.length]).toEqual([EVENT_LOG_LIMIT, GYRO_LOG_LIMIT]);
    expect(events.at(-1)).toMatchObject({ type: "move", seq: EVENT_LOG_LIMIT + 22 });
    expect(events.some((event) => event.type === "gyro")).toBe(false);
    expect(state().cube.moveCount).toBe(EVENT_LOG_LIMIT + 20);
  });

  test("a listener that throws or leaves does not stop the others", () => {
    const { lab, device } = synced();
    // Where the error would surface as uncaught.
    const later = vi.spyOn(globalThis, "queueMicrotask").mockImplementation(() => {});
    const last = vi.fn();
    lab.subscribe(() => {
      throw new Error("synthetic");
    });
    const leave = lab.subscribe(last);
    turn(device, 1, "R");
    expect(last).toHaveBeenCalledTimes(1);
    leave();
    turn(device, 2, "R");
    expect(last).toHaveBeenCalledTimes(1);
    expect(later).toHaveBeenCalledTimes(2);
    expect(later.mock.calls[0][0]).toThrow("synthetic");
    later.mockRestore();
  });
});

describe("connecting", () => {
  test("connect() reaches the device inside the click", () => {
    const { actions, cubes } = setUp();
    actions.connect();
    expect(cubes[0].connects).toBe(1);
    actions.connect();
    expect(cubes).toHaveLength(1);
    expect(cubes[0].connects).toBe(1);
  });

  test("shows progress, name and details, and asks for state, details and battery", () => {
    const { state, actions, cubes } = setUp();
    actions.connect();
    expect(state().connection).toMatchObject({ kind: "bluetooth", status: "connecting", progress: null });
    cubes[0].options.onProgress!("Connecting to the cube");
    expect(state().connection.progress).toBe("Connecting to the cube");
    cubes[0].succeed();
    expect(state().connection).toEqual({
      kind: "bluetooth", status: "connected", progress: null, deviceName: "GAN-SYNTHETIC", info: INFO, endReason: null,
    });
    expect(cubes[0].sent).toEqual(["requestFacelets", "requestInfo", "requestBattery"]);
    expect(state().cube).toMatchObject({ request: "waiting", sync: "unknown", syncReason: "connected" });
    cubes[0].emit({ type: "battery", percent: 61 });
    expect(state().batteryPercent).toBe(61);
  });

  test("a failure gives its reason and message, which go with the next attempt", () => {
    const { state, actions, cubes } = setUp();
    actions.connect();
    cubes[0].fail("Synthetic failure. (Code: NetworkError)");
    expect(state().connection).toMatchObject({ status: "disconnected", endReason: "failed", progress: null });
    expect(state().message).toMatchObject({ kind: "problem", text: "Synthetic failure. (Code: NetworkError)" });
    actions.connect();
    expect(state().message).toBeNull();
    expect(state().connection.endReason).toBeNull();
    expect(cubes).toHaveLength(1);
    cubes[0].succeed();
    expect(state().message).toBeNull();
  });

  test("cancelling is not a problem", () => {
    const { state, actions } = setUp();
    actions.connect();
    actions.disconnect();
    expect(state().connection).toMatchObject({ status: "disconnected", endReason: "cancelled" });
    expect(state().message).toBeNull();
  });

  test("losing the cube clears what is no longer known, and reconnecting uses the same device", () => {
    const { state, actions, device, cubes } = synced();
    device.emit({ type: "battery", percent: 61 });
    gyro(device);
    turn(device, 1, "R");
    expect(state().cube).toMatchObject({ moveCount: 1, lastMove: { move: "R" } });
    device.end("lost");
    expect(state()).toMatchObject({
      batteryPercent: null,
      gyro: null,
      connection: { status: "disconnected", endReason: "lost", deviceName: null, info: null },
      cube: { sync: "lost", syncReason: "disconnected", request: "idle", current: { facelets: after("R") } },
    });
    actions.connect();
    device.succeed();
    expect(cubes).toHaveLength(1);
    expect(state().cube).toMatchObject({ moveCount: 0, lastMove: null, sync: "lost" });
    snapshot(device, 2, after("R", "U"));
    expect(state().cube).toMatchObject({ sync: "synced", discontinuities: 1, lastReportMatched: null });
    // Still one log and one rising `seq`. Number 4 was the gyro sample.
    expect(state().log.events.map(({ seq }) => seq)).toEqual([0, 1, 2, 3, 5, 6, 7, 8, 9]);
  });

  test("bad data is mentioned once per connection, and always logged", () => {
    const { state, actions, device } = synced();
    const bad = () => device.emit({ type: "error", code: "unexpected-data", message: "Synthetic bad data." });
    bad();
    expect(state().message?.text).toBe("Synthetic bad data.");
    actions.dismissMessage();
    bad();
    expect(state().message).toBeNull();
    expect(state().log.events.filter(({ type }) => type === "error")).toHaveLength(2);
  });

  test("nothing from a replaced device gets through", () => {
    const { state, actions, device } = synced();
    actions.startSimulatedCube();
    expect(device.status).toBe("disconnected");
    expect(device.listeners).toBe(0);
    const before = state();
    device.options.onProgress!("late");
    snapshot(device, 9);
    expect(state()).toBe(before);
    expect(state().connection.kind).toBe("simulated");
  });

  test("a browser without Web Bluetooth says so in the state", () => {
    expect(setUp({ bluetoothSupported: false }).state().bluetoothSupported).toBe(false);
  });
});

describe("the cube's report", () => {
  test("agreement, disagreement, and reports that prove nothing", () => {
    const { state, device } = synced();
    turn(device, 1, "R");
    snapshot(device, 1, after("R"));
    expect(state().cube).toMatchObject({ lastReportMatched: true, sync: "synced", syncReason: "snapshot" });
    const other = snapshot(device, 1, after("U"), "accumulated");
    expect(state().cube).toMatchObject({ lastReport: other, lastReportMatched: null, current: { facelets: after("R") } });
    snapshot(device, 1, after("U"));
    expect(state().cube).toMatchObject({
      lastReportMatched: false, syncReason: "snapshot-mismatch", discontinuities: 1, current: { facelets: after("U"), source: "device", deviceSerial: 1 },
    });
  });

  test("missing moves are counted, and the state is not trusted", () => {
    const { state, device } = synced();
    turn(device, 3, "R");
    expect(state().cube).toMatchObject({ sync: "lost", syncReason: "missing-moves", missedMoves: 2 });
  });
});

describe("asking for the state", () => {
  test("waiting is set before sending, because the simulated cube answers at once", () => {
    const { state, actions, seen } = setUp();
    actions.startSimulatedCube();
    expect(seen.map(({ cube }) => cube.request)).toContain("waiting");
    expect(state().cube).toMatchObject({ request: "idle", sync: "synced" });
    const count = seen.length;
    actions.requestState();
    expect(seen.slice(count).map(({ cube }) => cube.request)).toEqual(["waiting", "idle"]);
  });

  test("only one request at a time", () => {
    const { actions, device } = synced();
    const asks = device.asks;
    actions.requestState();
    actions.requestState();
    expect(device.asks).toBe(asks + 1);
  });

  test("no answer in time is unanswered, and a late answer clears it", () => {
    const { state, actions, device, clock } = synced();
    actions.requestState();
    clock.advance(STATE_REQUEST_TIMEOUT_MS - 1);
    snapshot(device, 0, SOLVED_FACELETS, "accumulated");
    expect(state().cube.request).toBe("waiting");
    clock.advance(1);
    expect(state().cube.request).toBe("unanswered");
    snapshot(device, 0);
    expect(state().cube.request).toBe("idle");
    actions.requestState();
    clock.advance(STATE_REQUEST_TIMEOUT_MS);
    actions.requestState();
    expect(state().cube.request).toBe("waiting");
    device.end("lost");
    expect(state().cube.request).toBe("idle");
  });

  test("a request that cannot be sent goes back to idle and says why, until it works", async () => {
    const { state, actions, device } = synced();
    device.answer = { status: "failed", message: "synthetic" };
    actions.requestState();
    await settle();
    expect(state().cube.request).toBe("idle");
    expect(state().message).toMatchObject({ kind: "problem", text: expect.stringContaining("could not ask the cube") });
    device.answer = { status: "sent" };
    actions.requestState();
    expect(state().message).toBeNull();
  });

  test("a cube that cannot be asked is never asked", () => {
    const { state, actions, cubes, clock } = setUp();
    actions.connect();
    const commands = { ...INFO.capabilities.commands, requestFacelets: false };
    cubes[0].succeed({ ...INFO, capabilities: { ...INFO.capabilities, commands } });
    actions.requestState();
    clock.advance(30_000);
    expect(cubes[0].asks).toBe(0);
    expect(state().cube.request).toBe("idle");
  });

  test("while not in sync it keeps asking at a sensible pace, and goes back to checks once in sync", () => {
    const { device, clock } = synced();
    const quiet = device.asks;
    expect(quiet).toBe(1);
    turn(device, 3, "R");
    expect(device.asks).toBe(quiet); // The missing moves may still arrive.
    for (let second = 0; second < 60; second++) {
      clock.advance(1000);
      // Answered, but with a state that cannot be a cube, so it stays out of sync.
      snapshot(device, 3, "U".repeat(54));
    }
    const asked = device.asks - quiet;
    expect(asked).toBeGreaterThan(15);
    expect(asked).toBeLessThan(25);
    snapshot(device, 3, after("R"));
    const done = device.asks;
    clock.advance(CHECK_MS - 1);
    expect(device.asks).toBe(done);
    clock.advance(1);
    expect(device.asks).toBe(done + 1);
  });

  test("a cube that never answers is asked again, but not all the time, and not once disconnected", () => {
    const { device, state, clock } = (() => {
      const kit = setUp();
      return { ...kit, device: kit.connect() };
    })();
    clock.advance(60_000);
    expect(device.asks).toBeGreaterThan(5);
    expect(device.asks).toBeLessThan(10);
    device.end("lost");
    const { asks } = device;
    clock.advance(60_000);
    expect(device.asks).toBe(asks);
    expect(state().cube.request).toBe("idle");
    expect(clock.waiting).toBe(0);
  });
});

describe("the cube's address", () => {
  const answer = async (device: ScriptedCube, isRetry = false) => {
    let given: string | null | undefined;
    void device.options.requestMac!({ deviceName: "GAN-SYNTHETIC", isRetry }).then((mac) => (given = mac));
    await settle();
    return () => given;
  };

  test("asked for once, saved only when connected, then used without a prompt", async () => {
    const { lab, state, actions, cubes, storage } = setUp();
    actions.connect();
    const given = await answer(cubes[0]);
    expect(state().macPrompt).toEqual({ deviceName: "GAN-SYNTHETIC", isRetry: false });
    actions.submitMac("aa-bb-cc-dd-ee-01 ");
    await settle();
    expect(given()).toBe(MAC);
    expect(state().macPrompt).toBeNull();
    expect([storage.length, state().macRemembered]).toEqual([0, false]);
    cubes[0].succeed();
    await settle();
    expect(storage.getItem(MAC_KEY)).toBe(MAC);
    expect([storage.length, state().macRemembered, lab.rememberedMac()]).toEqual([1, true, MAC]);

    cubes[0].end("lost");
    actions.connect();
    expect((await answer(cubes[0]))()).toBe(MAC);
    expect(state().macPrompt).toBeNull();
  });

  test("a failed attempt saves nothing and keeps the old one", async () => {
    const { state, actions, cubes, storage } = setUp();
    storage.setItem(MAC_KEY, OTHER);
    actions.connect();
    const given = await answer(cubes[0], true);
    expect(state().macPrompt).toEqual({ deviceName: "GAN-SYNTHETIC", isRetry: true });
    actions.submitMac(MAC);
    await settle();
    expect(given()).toBe(MAC);
    cubes[0].fail("synthetic");
    await settle();
    expect(storage.getItem(MAC_KEY)).toBe(OTHER);
  });

  test("a badly formed address keeps the prompt, with a message that does not repeat it", async () => {
    const { state, actions, cubes } = setUp();
    actions.connect();
    const given = await answer(cubes[0]);
    actions.submitMac("AA:BB:CC:DD:EE:0");
    expect(state().macPrompt).not.toBeNull();
    expect(state().message).toMatchObject({ kind: "problem", text: expect.stringContaining("not a MAC address") });
    expect(state().message!.text).not.toContain("EE:0");
    actions.submitMac(MAC);
    await settle();
    expect(given()).toBe(MAC);
    expect(state().message).toBeNull();
  });

  test("cancelling the prompt answers null, and so does the end of the attempt", async () => {
    const { state, actions, cubes } = setUp();
    actions.connect();
    const given = await answer(cubes[0]);
    actions.cancelMac();
    await settle();
    expect(given()).toBeNull();
    expect(state().macPrompt).toBeNull();
    const again = await answer(cubes[0]);
    expect(state().macPrompt).not.toBeNull();
    actions.disconnect();
    await settle();
    expect([again(), state().macPrompt]).toEqual([null, null]);
  });

  test("forgetting it removes it and asks next time", async () => {
    const { lab, state, actions, cubes, storage } = setUp();
    storage.setItem(MAC_KEY, MAC);
    actions.forgetMac();
    expect([storage.length, state().macRemembered, lab.rememberedMac()]).toEqual([0, false, null]);
    expect(state().message?.kind).toBe("info");
    actions.connect();
    await answer(cubes[0]);
    expect(state().macPrompt).not.toBeNull();
  });

  test("a failure that a wrong saved address could cause says how to change it", () => {
    const { state, actions, cubes } = setUp();
    actions.connect();
    cubes[0].fail("Synthetic. (Code: lost-while-checking)");
    expect(state().message!.text).toContain("Saved MAC address");
  });

  test("blocked or damaged storage does not stop anything, and is admitted", async () => {
    const blocked = () => {
      throw new Error("synthetic");
    };
    const { createMacStore } = await import("../src/app/macStore");
    const { state, actions, cubes, lab } = setUp({ mac: createMacStore(blocked) });
    actions.connect();
    await answer(cubes[0]);
    actions.submitMac(MAC);
    await settle();
    cubes[0].succeed();
    await settle();
    expect(lab.rememberedMac()).toBe(MAC);
    expect(state().message).toMatchObject({ kind: "info", text: expect.stringContaining("did not let the app save") });
    actions.forgetMac();
    expect([lab.rememberedMac(), state().macRemembered]).toEqual([null, false]);

    const damaged = setUp();
    damaged.storage.setItem(MAC_KEY, "not an address");
    expect(damaged.lab.rememberedMac()).toBeNull();
    // Reading works but writing does not, as when a policy makes storage read-only.
    const fixed = { getItem: () => MAC, setItem: blocked, removeItem: blocked };
    const readOnly = setUp({ mac: createMacStore(() => fixed) });
    readOnly.actions.forgetMac();
    expect(readOnly.state()).toMatchObject({ macRemembered: true, message: { kind: "problem" } });
  });
});

describe("simulated cube", () => {
  test("starts solved and in sync, turns, and each start gives a new one", () => {
    const { state, actions } = setUp();
    actions.startSimulatedCube();
    expect(state()).toMatchObject({
      connection: { kind: "simulated", status: "connected", deviceName: null },
      cube: { sync: "synced", current: { facelets: SOLVED_FACELETS } },
      batteryPercent: 80,
    });
    actions.turnSimulatedCube("R");
    expect(state().cube).toMatchObject({ moveCount: 1, current: { facelets: after("R") } });
    actions.startSimulatedCube();
    expect(state().cube).toMatchObject({ moveCount: 0, discontinuities: 0, current: { facelets: SOLVED_FACELETS } });
    expect(state().log.events[0].seq).toBe(0);
    actions.disconnect();
    expect(state().connection).toMatchObject({ kind: "simulated", status: "disconnected", endReason: "requested" });
    const before = state();
    actions.turnSimulatedCube("U");
    expect(state()).toBe(before);
  });
});

describe("recording", () => {
  test("needs a live cube, and says so until there is one", () => {
    const { state, actions } = setUp();
    actions.startRecording();
    expect(state()).toMatchObject({ recording: { status: "none" }, message: { kind: "problem", text: "Connect a cube before you record." } });
    actions.startSimulatedCube();
    expect(state().message).toBeNull();
  });

  test("starts and ends with the tracker's state, and counts events, time and breaks", () => {
    const { state, actions, device, clock } = synced();
    turn(device, 3, "R");
    snapshot(device, 3, after("R"));
    actions.editRecording({ label: "before" });
    actions.startRecording();
    expect(state().recording).toEqual({
      status: "recording", label: "before", expectedAlgorithm: null, notes: null, eventCount: 0, durationMs: 0,
      startState: { facelets: after("R"), source: "device", deviceSerial: 3 }, endState: null, discontinuities: 0, exported: false,
      startChecked: null, endChecked: null, fileSeen: false,
    });
    clock.advance(700);
    turn(device, 4, "U");
    actions.editRecording({ notes: "during" });
    turn(device, 6, "F");
    snapshot(device, 6, after("R", "U", "D", "F"));
    expect(state().recording).toMatchObject({ eventCount: 3, durationMs: 700, discontinuities: 1 });
    clock.advance(300);
    actions.stopRecording();
    clock.advance(5000);
    turn(device, 7, "B");
    expect(state().recording).toMatchObject({
      status: "stopped", eventCount: 3, durationMs: 1000, label: "before", notes: "during", exported: false,
      endState: { facelets: after("R", "U", "D", "F"), source: "device", deviceSerial: 6 },
    });
  });

  test("a start or end that is not in sync is not claimed", () => {
    const { state, actions, device } = synced();
    turn(device, 3, "R");
    actions.startRecording();
    actions.stopRecording();
    expect(state().recording).toMatchObject({ startState: null, endState: null });
  });

  test("goes on through a loss and a reconnection, with the time still running", () => {
    const { state, actions, device, clock, files } = synced();
    actions.startRecording();
    device.end("lost");
    for (let second = 1; second <= 5; second++) {
      clock.advance(1000);
      expect(state().recording.durationMs).toBeGreaterThanOrEqual(second * 1000 - 500);
    }
    expect(state().recording.status).toBe("recording");
    actions.connect();
    device.succeed();
    snapshot(device, 5, after("L"));
    actions.stopRecording();
    actions.exportRecording();
    const { events, endState } = load(files[0].text);
    expect(events.map((event) => (event.type === "connection" ? (event.reason ?? event.status) : event.type))).toEqual([
      "lost", "connecting", "connected", "facelets",
    ]);
    expect(endState?.facelets).toBe(after("L"));
  });

  test("another kind of cube stops it and keeps it", () => {
    const { state, actions, device } = synced();
    actions.startRecording();
    turn(device, 1, "R");
    actions.startSimulatedCube();
    actions.turnSimulatedCube("U");
    expect(state().recording).toMatchObject({ status: "stopped", eventCount: 1, exported: false, endState: { facelets: after("R") } });
  });

  test("an unsaved one is never replaced, and a saved one is, with empty details", () => {
    const { state, actions } = setUp();
    actions.startSimulatedCube();
    actions.editRecording({ label: "one" });
    actions.startRecording();
    actions.startRecording();
    expect(state().message).toBeNull();
    actions.stopRecording();
    const { recording } = state();
    actions.startRecording();
    expect(state().recording).toBe(recording);
    expect(state().message).toMatchObject({ kind: "problem", text: "Save or throw away the last recording first." });
    actions.exportRecording();
    expect(state().recording).toMatchObject({ status: "stopped", exported: true, label: "one" });
    expect(state().message?.kind).toBe("info");
    // Nobody has seen the file yet.
    const sent = state().recording;
    actions.startRecording();
    expect(state().recording).toBe(sent);
    expect(state().message).toMatchObject({ kind: "problem", text: expect.stringContaining("Check that the last file") });
    actions.confirmFile();
    actions.startRecording();
    // The one event is the state at the start.
    expect(state().recording).toMatchObject({ status: "recording", exported: false, fileSeen: false, label: null, eventCount: 1 });
  });

  test("editing after saving makes it unsaved, and the next file has the change", () => {
    const { state, actions, files } = setUp();
    actions.startSimulatedCube();
    actions.startRecording();
    actions.stopRecording();
    actions.editRecording({ label: "Synthetic Slow M!" });
    actions.exportRecording();
    actions.editRecording({ label: "Synthetic Slow M!" });
    expect(state().recording.exported).toBe(true);
    actions.editRecording({ notes: "more" });
    expect(state().recording.exported).toBe(false);
    actions.exportRecording();
    expect(load(files[1].text)).toMatchObject({ label: "Synthetic Slow M!", notes: "more" });
    expect(files[1].name).toMatch(/^cube-2026-01-31-\d{6}-synthetic-slow-m\.json$/);
  });

  test("throwing it away works while running and stopped, and empties the details", () => {
    const { state, actions, files } = setUp();
    actions.startSimulatedCube();
    for (const stop of [false, true]) {
      actions.startRecording();
      actions.editRecording({ label: "gone" });
      if (stop) actions.stopRecording();
      actions.discardRecording();
      expect(state().recording).toMatchObject({ status: "none", label: null, eventCount: 0 });
      actions.turnSimulatedCube("R");
      expect(state().recording.eventCount).toBe(0);
    }
    expect(files).toEqual([]);
  });

  test("a file that lacks something is not a clean copy: the problems are shown and it stays unsaved", () => {
    const { state, actions, device, files } = synced();
    actions.startRecording();
    device.emit({ type: "move", move: "R", hostMoveMs: 1, deviceSerial: NaN });
    for (let i = 0; i < 5; i++) device.emit({ type: "battery", percent: NaN });
    actions.stopRecording();
    actions.exportRecording();
    expect(files).toHaveLength(1);
    expect(state().recording).toMatchObject({ status: "stopped", exported: false });
    expect(state().message).toMatchObject({ kind: "problem" });
    expect(state().message!.text).toMatch(/not a full copy.*Event 1: "deviceSerial" must be a whole number, not NaN\. It was left empty\..*more like this/);
    expect(hasUnsavedRecording(state())).toBe(true);
    expect(load(files[0].text).events).toHaveLength(1);
  });

  test("a file this app could not open again says so", () => {
    const { state, actions, files } = setUp({ app: { version: 5 as never, commit: null } });
    actions.startSimulatedCube();
    actions.startRecording();
    actions.stopRecording();
    actions.exportRecording();
    expect(readCapture(files[0].text).ok).toBe(false);
    expect(state().message!.text).toContain("this app cannot open it");
    expect(state().recording.exported).toBe(false);
  });

  test("a download that the browser refuses keeps the recording unsaved", () => {
    const { state, actions } = setUp({
      saveFile: () => {
        throw new Error("synthetic");
      },
    });
    actions.startSimulatedCube();
    actions.startRecording();
    actions.stopRecording();
    actions.exportRecording();
    expect(state()).toMatchObject({ recording: { exported: false }, message: { kind: "problem" } });
  });

  test("suggests saving after 10 minutes, once each 10, without stopping or hiding a problem", () => {
    const { state, actions, device, clock } = synced();
    actions.startRecording();
    clock.advance(REMIND_MS - 1000);
    expect(state().message).toBeNull();
    clock.advance(2000);
    expect(state()).toMatchObject({ recording: { status: "recording" }, message: { kind: "info", text: expect.stringContaining("10 minutes") } });
    actions.dismissMessage();
    clock.advance(REMIND_MS - 2000);
    expect(state().message).toBeNull();
    device.emit({ type: "error", code: "unexpected-data", message: "Synthetic problem." });
    clock.advance(5000);
    expect(state().message!.text).toBe("Synthetic problem.");
    actions.dismissMessage();
    clock.advance(1000);
    expect(state().message!.text).toContain("20 minutes");
    actions.stopRecording();
    expect(state().message).toBeNull();
  });
});

describe("a page that was asleep", () => {
  const cases: [string, (kit: ReturnType<typeof synced>) => void][] = [
    ["a frozen page, noticed by the next timer", ({ clock }) => (clock.stall(PAUSE_MS + 1000), clock.advance(500))],
    ["a hidden page, even if some events arrived", ({ lab, clock, device }) => {
      lab.setHidden(true);
      for (let i = 0; i < 12; i++) {
        clock.advance(500);
        gyro(device);
      }
      lab.setHidden(false);
    }],
  ];
  test.each(cases)("%s: not in sync until a new snapshot arrives", (_name, sleep) => {
    const kit = synced();
    const { state, actions, device } = kit;
    turn(device, 1, "R");
    actions.startRecording();
    const { asks } = device;
    sleep(kit);
    expect(state().cube).toMatchObject({ sync: "lost", syncReason: "missing-moves", request: "waiting", current: { facelets: after("R") } });
    expect(device.asks).toBe(asks + 1);
    turn(device, 2, "U");
    expect(state().cube.sync).toBe("lost");
    snapshot(device, 2, after("R", "U"));
    expect(state().cube).toMatchObject({ sync: "synced", discontinuities: 1 });
    expect(state().recording).toMatchObject({ status: "recording", discontinuities: 1 });
  });

  test("events that arrive first after a sleep are not joined to the old state", () => {
    const { state, clock, device } = synced();
    clock.stall(PAUSE_MS + 1);
    turn(device, 1, "R");
    expect(state().cube).toMatchObject({ sync: "lost", current: { facelets: SOLVED_FACELETS } });
  });

  test("stopping a recording right after a sleep does not claim an end state", () => {
    const { state, actions, clock } = synced();
    actions.startRecording();
    clock.stall(PAUSE_MS + 1);
    actions.stopRecording();
    expect(state().recording.endState).toBeNull();
  });

  test("the wall clock counts too, because the other one can stand still while a phone sleeps", () => {
    let slept = 0;
    const { lab, state } = synced({ wallClock: () => new Date(1_800_000_000_000 + slept) });
    lab.setHidden(true);
    slept = 600_000;
    lab.setHidden(false);
    expect(state().cube.sync).toBe("lost");
  });

  test("a short look away, or a sleep without a cube, changes nothing", () => {
    const { lab, state, clock } = synced();
    lab.setHidden(true);
    clock.advance(PAUSE_MS - 1000);
    lab.setHidden(false);
    expect(state().cube.sync).toBe("synced");
    const none = setUp();
    const before = none.state();
    none.lab.setHidden(true);
    none.clock.stall(60_000);
    none.lab.setHidden(false);
    expect(none.state()).toBe(before);
  });
});

describe("replay", () => {
  const text = recordFile();
  const capture = load(text);

  async function loaded(file = fileOf(text)) {
    const kit = setUp();
    kit.actions.loadReplay(file);
    await settle();
    return kit;
  }

  test("loads paused at the start, with the recorded cube and details", async () => {
    const { state } = await loaded();
    expect(state()).toMatchObject({
      connection: { kind: "replay", status: "connected", deviceName: null, info: { kind: "simulated" }, endReason: null },
      cube: { sync: "synced", current: capture.startState, moveCount: 0, request: "idle" },
      replay: {
        status: "paused", fileName: "synthetic.json", label: "Synthetic: four turns", expectedAlgorithm: "R U R' U'", notes: "odd",
        speed: 1, position: 0, eventCount: capture.events.length, positionMs: 0, durationMs: 900,
      },
      log: { events: [] },
      message: null,
    });
  });

  test("plays to the recorded end state, pauses, changes speed, restarts and plays again", async () => {
    const { state, actions, clock } = await loaded();
    actions.playReplay();
    clock.advance(450);
    expect(state()).toMatchObject({ replay: { status: "playing", position: 3 }, cube: { moveCount: 2, current: { facelets: after("R", "U") } } });
    actions.pauseReplay();
    clock.advance(5000);
    expect(state().replay).toMatchObject({ status: "paused", position: 3, positionMs: 450 });
    actions.setReplaySpeed(10);
    actions.playReplay();
    clock.advance(45);
    expect(state()).toMatchObject({ replay: { status: "finished", speed: 10, positionMs: 900 }, cube: { sync: "synced", current: capture.endState } });
    actions.restartReplay();
    expect(state()).toMatchObject({ replay: { status: "paused", position: 0, speed: 10 }, cube: { moveCount: 0, current: capture.startState }, log: { events: [] } });
    actions.playReplay();
    clock.advance(100);
    actions.playReplay();
    expect(state().replay.status).toBe("playing");
    clock.advance(100);
    expect(state()).toMatchObject({ replay: { status: "finished" }, cube: { current: capture.endState, moveCount: 4 } });
    expect(state().log.events.map(({ seq }) => seq)).toEqual(capture.events.map(({ seq }) => seq));
  });

  test("a recorded loss is shown as the recorded cube's, and leaving forgets it", async () => {
    const live = synced();
    live.actions.startRecording();
    live.clock.advance(100);
    live.device.end("lost");
    live.actions.stopRecording();
    live.actions.exportRecording();
    const { state, actions, clock } = await loaded(fileOf(live.files[0].text));
    actions.playReplay();
    clock.advance(1000);
    expect(state().connection).toMatchObject({ kind: "replay", status: "disconnected", endReason: "lost", deviceName: null });
    actions.connect();
    actions.requestState();
    actions.startRecording();
    expect(state()).toMatchObject({ connection: { kind: "replay" }, recording: { status: "none" }, message: { kind: "problem" } });
    actions.disconnect();
    expect(state()).toMatchObject({
      connection: { kind: null, status: "disconnected", endReason: null },
      cube: { current: null, sync: "unknown" },
      replay: { status: "none", fileName: null },
      log: { events: [] },
      message: null,
    });
    clock.advance(5000);
    expect(clock.waiting).toBe(0);
  });

  test("stops and keeps a running recording, then disconnects the cube", async () => {
    const { state, actions, device } = synced();
    actions.startRecording();
    turn(device, 1, "R");
    actions.loadReplay(fileOf(text));
    expect(state().recording.status).toBe("recording");
    await settle();
    expect(state()).toMatchObject({ connection: { kind: "replay" }, recording: { status: "stopped", eventCount: 1, endState: { facelets: after("R") } } });
    expect(device.status).toBe("disconnected");
  });

  test.each<[string, File, string]>([
    ["not JSON", fileOf("{"), "not valid JSON"],
    ["another file", fileOf("{}"), "not a cube recording"],
    ["cannot be read", Object.assign(fileOf(text), { text: () => Promise.reject(new Error("synthetic")) }), "could not read"],
    ["too large", Object.defineProperty(fileOf(text), "size", { value: MAX_FILE_BYTES + 1 }), "up to 64 MB"],
  ])("%s: nothing changes but a message", async (_name, file, problem) => {
    const { state, actions, device } = synced();
    const read = vi.spyOn(file, "text");
    actions.startRecording();
    const { message: _, ...before } = state();
    actions.loadReplay(file);
    await settle();
    const { message, ...now } = state();
    expect(now).toEqual(before);
    expect(message).toMatchObject({ kind: "problem", text: expect.stringContaining(problem) });
    expect(device.status).toBe("connected");
    expect(read).toHaveBeenCalledTimes(problem.includes("64 MB") ? 0 : 1);
  });

  test("a file that is still being read gives way to another choice", async () => {
    const { state, actions } = setUp();
    actions.loadReplay(fileOf(text));
    actions.startSimulatedCube();
    await settle();
    expect(state()).toMatchObject({ connection: { kind: "simulated" }, message: null });
    actions.loadReplay(fileOf(text, "first.json"));
    actions.loadReplay(fileOf(text, "second.json"));
    await settle();
    expect(state()).toMatchObject({ replay: { fileName: "second.json" }, message: null });
  });

  test("after a replay a Bluetooth cube gets a new device and tracking", async () => {
    const { state, actions, cubes } = await loaded();
    actions.disconnect();
    actions.connect();
    expect(cubes).toHaveLength(1);
    expect(state().cube).toMatchObject({ current: null, discontinuities: 0 });
  });
});

test("closing stops every timer and disconnects", () => {
  const { lab, state, actions, clock, device } = synced();
  actions.startRecording();
  turn(device, 5, "R");
  lab.close();
  expect(clock.waiting).toBe(0);
  expect(device.status).toBe("disconnected");
  expect(state() satisfies LabState).toMatchObject({ connection: { kind: null }, recording: { status: "none" } });
});

test("messages have new ids, and can be closed", () => {
  const { state, actions } = setUp();
  actions.startRecording();
  const first = state().message!;
  actions.startRecording();
  expect(state().message).toMatchObject({ kind: first.kind, text: first.text });
  expect(state().message!.id).not.toBe(first.id);
  actions.dismissMessage();
  expect(state().message).toBeNull();
});
