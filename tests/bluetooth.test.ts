// Drives the adapter with a made-up library. All names, addresses and events are synthetic.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ConnectSmartCubeOptions, SmartCubeEvent } from "smartcube-web-bluetooth";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState, toFacelets } from "../src/cube/state";
import { BluetoothCube, type Library, type LibraryConnection } from "../src/device/bluetooth";
import { startTracking, track } from "../src/device/tracker";
import type { ConnectOptions, DeviceEvent } from "../src/device/types";

const MAC = "AA:BB:CC:DD:EE:FF";
const NAME = "GAN-synthetic-EEFF";
const HARDWARE_NAME = "GANhwEEFF";

const cube = await loadCube();
const after = (...moves: QuarterTurn[]) => toFacelets(applyMoves(solvedState(cube), moves));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => ([resolve, reject] = [yes, no]));
  return { promise, resolve, reject };
}

type Observer = Parameters<LibraryConnection["events$"]["subscribe"]>[0];

function fakeConnection(changes: Partial<LibraryConnection> = {}) {
  const observers = new Set<Observer>();
  const connection = {
    deviceName: NAME,
    deviceMAC: MAC,
    protocol: { id: "gan-gen2", name: "GAN Gen2" },
    capabilities: { gyroscope: true, battery: true, facelets: true, hardware: true, reset: true },
    events$: {
      subscribe(observer: Observer) {
        observers.add(observer);
        // Unsubscribing does nothing here, so that late events reach the adapter.
        return { unsubscribe: () => {} };
      },
    },
    ...changes,
    sendCommand: vi.fn<LibraryConnection["sendCommand"]>(async () => {}),
    disconnect: vi.fn(async () => {}),
  };
  const send = (event: SmartCubeEvent) => observers.forEach((observer) => observer.next(event));
  const complete = () => observers.forEach((observer) => observer.complete());
  return { connection, send, complete };
}

interface Call {
  options: ConnectSmartCubeOptions;
  choose: () => void;
  refuse: (error: Error) => void;
  finish: (connection: LibraryConnection) => void;
  fail: (error: unknown) => void;
  device: { name: string; gatt: { connect: () => Promise<unknown>; disconnect: () => void } } | null;
}

let calls: Call[];
let gatt: { connected: boolean; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> };

/** Behaves like the real one, but each step waits for the test. */
const library: Library = async (options) => {
  const result = deferred<LibraryConnection>();
  const call = { options, finish: result.resolve, fail: result.reject, device: null } as unknown as Call;
  calls.push(call);
  options.onStatus?.("Select your cube…");
  call.device = (await navigator.bluetooth.requestDevice({ acceptAllDevices: true })) as unknown as Call["device"];
  options.onStatus?.("Connecting…");
  return result.promise;
};

beforeEach(() => {
  calls = [];
  gatt = { connected: true, connect: vi.fn(async () => {}), disconnect: vi.fn() };
  const device = { id: "synthetic-id", name: NAME, gatt };
  const requestDevice = () =>
    new Promise((resolve, reject) => {
      const call = calls.at(-1)!;
      call.choose = () => resolve(device);
      call.refuse = reject;
    });
  vi.stubGlobal("navigator", { bluetooth: { requestDevice } });
});
afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve));

function setUp() {
  const device = new BluetoothCube(library);
  const events: DeviceEvent[] = [];
  device.subscribe((event) => events.push(event));
  return { device, events };
}

function start(device: BluetoothCube, options?: ConnectOptions) {
  const outcome = { value: "pending" as "pending" | "connected" | Error };
  device.connect(options).then(
    () => (outcome.value = "connected"),
    (error: Error) => (outcome.value = error),
  );
  return { outcome, call: calls.at(-1)! };
}

async function connected(changes?: Partial<LibraryConnection>) {
  const { device, events } = setUp();
  const { call } = start(device);
  call.choose();
  const fake = fakeConnection(changes);
  call.finish(fake.connection);
  await settle();
  expect(device.status).toBe("connected");
  return { device, events, call, ...fake };
}

const story = (events: DeviceEvent[]) =>
  events.map((event) => {
    if (event.type === "connection") return event.reason ?? event.status;
    return event.type === "error" ? event.code : event.type;
  });

const move = (serial: number | undefined, turn: string, changes = {}): SmartCubeEvent => ({
  type: "MOVE", timestamp: 1000, localTimestamp: 1000, cubeTimestamp: 50, face: 0, direction: 0, move: turn, serial, ...changes,
});
const snapshot = (serial: number, facelets: string): SmartCubeEvent => ({
  type: "FACELETS", timestamp: 1000, source: "device", serial, facelets,
});

describe("connecting", () => {
  test("the chooser opens before connect() returns", () => {
    const requestDevice = vi.spyOn(navigator.bluetooth, "requestDevice");
    void new BluetoothCube(library).connect();
    // Nothing has been awaited since the call, so the click still counts.
    expect(requestDevice).toHaveBeenCalledTimes(1);
  });

  test("requestDevice is put back at once", () => {
    const before = navigator.bluetooth.requestDevice;
    void new BluetoothCube(library).connect();
    expect(navigator.bluetooth.requestDevice).toBe(before);
    class Native {
      requestDevice() {
        return new Promise(() => {});
      }
    }
    vi.stubGlobal("navigator", { bluetooth: new Native() });
    void new BluetoothCube(library).connect();
    expect(Object.hasOwn(navigator.bluetooth, "requestDevice")).toBe(false);
  });

  test("success: events, details and progress", async () => {
    const { device, events } = setUp();
    const progress: string[] = [];
    const { outcome, call } = start(device, { onProgress: (text) => progress.push(text) });
    expect(device.status).toBe("connecting");
    call.choose();
    await settle();
    call.options.onStatus?.(`Testing ${MAC}`);
    expect(outcome.value).toBe("pending");
    call.finish(fakeConnection().connection);
    await settle();
    expect(outcome.value).toBe("connected");
    expect(story(events)).toEqual(["connecting", "connected"]);
    expect(progress).toEqual(["Choose your cube", "Connecting to the cube"]);
    expect(device.name).toBe(NAME);
    expect(device.info).toEqual({
      kind: "bluetooth",
      protocol: "gan-gen2",
      hardwareVersion: null,
      softwareVersion: null,
      capabilities: { gyro: true, battery: true, commands: { requestFacelets: true, requestBattery: true, requestInfo: true } },
    });
    expect(events[1]).toMatchObject({ info: device.info });
  });

  test("events come before the promise settles", async () => {
    const order: string[] = [];
    const { device } = setUp();
    device.subscribe((event) => order.push(story([event])[0]));
    const first = device.connect().catch(() => order.push("rejected"));
    calls[0].choose();
    calls[0].fail(new Error("synthetic"));
    await first;
    const second = device.connect().then(() => order.push("resolved"));
    calls[1].choose();
    calls[1].finish(fakeConnection().connection);
    await second;
    expect(order).toEqual(["connecting", "connection-failed", "failed", "rejected", "connecting", "connected", "resolved"]);
  });

  test("refused without events when already aborted, connecting or connected", async () => {
    const { device, events } = setUp();
    await expect(device.connect({ signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
    expect(events).toEqual([]);
    const { call } = start(device);
    await expect(device.connect()).rejects.toThrow("already");
    call.choose();
    call.finish(fakeConnection().connection);
    await settle();
    await expect(device.connect()).rejects.toThrow("already");
    expect(story(events)).toEqual(["connecting", "connected"]);
    expect(calls).toHaveLength(1);
  });

  test("no Bluetooth in the browser is a failure", async () => {
    vi.stubGlobal("navigator", {});
    const { device, events } = setUp();
    await expect(device.connect()).rejects.toThrow("This browser cannot use Bluetooth");
    expect(story(events)).toEqual(["connecting", "connection-failed", "failed"]);
  });

  test.each([
    ["User cancelled the requestDevice() chooser.", "NotFoundError", "cancelled", /cancelled/],
    ["Bluetooth adapter not available.", "NotFoundError", "failed", /off or missing/],
    ["User denied the browser permission to scan for Bluetooth devices.", "NotFoundError", "failed", /not allowed/],
    ["Web Bluetooth API globally disabled.", "NotFoundError", "failed", /not available/],
    ["Must be handling a user gesture to show a permission request.", "SecurityError", "failed", /Press the connect button/],
  ])("chooser: %s", async (message, name, reason, shown) => {
    const { device, events } = setUp();
    const { outcome, call } = start(device);
    call.refuse(new DOMException(message, name));
    await settle();
    expect(story(events).at(-1)).toBe(reason);
    expect(outcome.value).toMatchObject({ message: expect.stringMatching(shown) });
    expect((outcome.value as Error).name === "AbortError").toBe(reason === "cancelled");
  });
});

describe("cancelling", () => {
  const stages: Record<string, (call: Call) => Promise<void>> = {
    "while the chooser is open": async () => {},
    "while connecting": async (call) => (call.choose(), settle()),
    "after the library asked for the address the first time": async (call) => {
      call.choose();
      await settle();
      await call.options.macAddressProvider!(call.device as never, false);
    },
    "while the user is asked for the address": async (call) => {
      call.choose();
      await settle();
      void call.options.macAddressProvider!(call.device as never, true);
    },
  };

  describe.each(Object.entries(stages))("%s", (_, reach) => {
    test.each(["signal", "disconnect()"])("by %s", async (how) => {
      const { device, events } = setUp();
      const abort = new AbortController();
      const answer = deferred<string | null>();
      const requestMac = vi.fn(() => answer.promise);
      const onProgress = vi.fn();
      const { outcome, call } = start(device, { signal: abort.signal, requestMac, onProgress });
      await reach(call);

      if (how === "signal") abort.abort();
      else await device.disconnect();
      expect(device.status).toBe("disconnected");
      expect(story(events)).toEqual(["connecting", "cancelled"]);
      await settle();
      expect(outcome.value).toMatchObject({ name: "AbortError" });
      expect(call.options.signal?.aborted).toBe(true);

      // The library carries on regardless, and even connects.
      const asked = requestMac.mock.calls.length;
      onProgress.mockClear();
      call.choose();
      call.options.onStatus?.("Verifying connection…");
      answer.resolve(MAC);
      expect(await call.options.macAddressProvider!({ name: NAME } as never, true)).toBeNull();
      const late = fakeConnection();
      call.finish(late.connection);
      await settle();
      late.send(move(1, "R"));
      expect(requestMac).toHaveBeenCalledTimes(asked);
      expect(onProgress).not.toHaveBeenCalled();
      expect(device.status).toBe("disconnected");
      expect(story(events)).toEqual(["connecting", "cancelled"]);
    });
  });

  test("a library connection that completes after a cancel is disconnected", async () => {
    const { device, events } = setUp();
    const { call } = start(device);
    call.choose();
    await settle();
    await device.disconnect();
    expect(gatt.disconnect).toHaveBeenCalledTimes(1);
    const late = fakeConnection();
    call.finish(late.connection);
    await settle();
    expect(late.connection.disconnect).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(2);
  });

  test("a connection that opens after a cancel is closed, unless a newer attempt has the cube", async () => {
    const { device } = setUp();
    const { call: old } = start(device);
    old.choose();
    await settle();
    const opening = deferred<void>();
    gatt.connect.mockReturnValue(opening.promise);
    const first = old.device!.gatt.connect().catch((error: Error) => error.name);
    const second = old.device!.gatt.connect().catch((error: Error) => error.name);
    await device.disconnect();
    gatt.disconnect.mockClear();
    opening.resolve();
    expect(await first).toBe("AbortError");
    expect(await second).toBe("AbortError");
    expect(gatt.disconnect).toHaveBeenCalled();

    const { call: third } = start(device);
    third.choose();
    await settle();
    const slow = deferred<void>();
    gatt.connect.mockReturnValue(slow.promise);
    const late = third.device!.gatt.connect().catch((error: Error) => error.name);
    await device.disconnect();
    start(device).call.choose();
    await settle();
    gatt.disconnect.mockClear();
    slow.resolve();
    expect(await late).toBe("AbortError");
    third.device!.gatt.disconnect();
    expect(gatt.disconnect).not.toHaveBeenCalled();
  });

  test("a listener may cancel as soon as connecting starts", async () => {
    const { device, events } = setUp();
    device.subscribe((event) => {
      if (event.type === "connection" && event.status === "connecting") void device.disconnect();
    });
    await expect(device.connect()).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toHaveLength(0);
    expect(story(events)).toEqual(["connecting", "cancelled"]);
  });

  test("aborting has no effect once connected", async () => {
    const { device } = setUp();
    const abort = new AbortController();
    const { call } = start(device, { signal: abort.signal });
    call.choose();
    call.finish(fakeConnection().connection);
    await settle();
    abort.abort();
    expect(device.status).toBe("connected");
  });
});

describe("the MAC address", () => {
  async function ask(answer: string | null | Error, device = setUp().device) {
    const requestMac = vi.fn(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const { outcome, call } = start(device, { requestMac });
    call.choose();
    await settle();
    const provider = call.options.macAddressProvider!;
    const first = await provider(call.device as never, false);
    expect(requestMac).not.toHaveBeenCalled();
    const last = await provider(call.device as never, true);
    return { device, outcome, call, provider, requestMac, first, last };
  }

  test("the user is asked once, only on the library's last call", async () => {
    const { first, last, provider, call, requestMac } = await ask(" aa-bb-cc-dd-ee-ff ");
    expect(first).toBeNull();
    expect(last).toBe(MAC);
    expect(await provider(call.device as never, true)).toBeNull();
    expect(requestMac.mock.calls).toEqual([[{ deviceName: NAME, isRetry: false }]]);
  });

  test("declining cancels", async () => {
    const { device, last, outcome } = await ask(null);
    expect(last).toBeNull();
    expect(device.status).toBe("disconnected");
    expect(outcome.value).toMatchObject({ name: "AbortError" });
  });

  test("something that is not an address fails, and so does a prompt that breaks", async () => {
    const wrong = await ask("AA:BB:CC");
    expect(wrong.last).toBeNull();
    expect(wrong.outcome.value).toMatchObject({ name: "Error", message: expect.stringContaining("not a Bluetooth address") });
    const broken = await ask(new Error(MAC));
    expect(broken.outcome.value).toMatchObject({ name: "Error", message: expect.stringContaining("could not be asked for") });
  });

  test("isRetry means that the last attempt used an entered address and failed", async () => {
    const isRetry = ({ requestMac }: Awaited<ReturnType<typeof ask>>) => (requestMac.mock.calls as unknown[][])[0][0];
    const first = await ask(MAC);
    expect(isRetry(first)).toMatchObject({ isRetry: false });
    first.call.fail(new Error("Timed out waiting for cube data. Check the Bluetooth MAC address and try again."));
    await settle();
    expect(first.outcome.value).toMatchObject({ message: expect.stringContaining("address may be wrong") });

    // The next attempt is a retry. It is cancelled, so the one after it is not.
    const second = await ask(MAC, first.device);
    expect(isRetry(second)).toMatchObject({ isRetry: true });
    await second.device.disconnect();
    const third = await ask(MAC, first.device);
    expect(isRetry(third)).toMatchObject({ isRetry: false });
    third.call.finish(fakeConnection().connection);
    await settle();
    expect(third.outcome.value).toBe("connected");
    await third.device.disconnect();

    // A failure without an entered address does not count either.
    const { call } = start(first.device);
    call.choose();
    call.fail(new Error("synthetic"));
    await settle();
    expect(isRetry(await ask(MAC, first.device))).toMatchObject({ isRetry: false });
  });

  test("without a way to ask, the attempt fails", async () => {
    const { device } = setUp();
    const { outcome, call } = start(device);
    call.choose();
    await settle();
    expect(await call.options.macAddressProvider!(call.device as never, true)).toBeNull();
    call.fail(new Error("Unable to determine cube MAC address, connection is not possible!"));
    await settle();
    expect(outcome.value).toMatchObject({ message: "The cube's Bluetooth address could not be found." });
  });
});

describe("while connected", () => {
  test("every library event becomes ours, with only the named fields", async () => {
    const { events, send } = await connected();
    // `extra` stands for anything a new library version might add.
    const extra = { deviceMAC: MAC, hardwareName: HARDWARE_NAME };
    events.length = 0;
    send({ ...move(0x1ff, "R'", { timestamp: 1200 }), ...extra });
    send({ ...move(12, "U", { localTimestamp: null, cubeTimestamp: null, timestamp: 1100 }), ...extra });
    send({ ...move(undefined, "F"), ...extra });
    send({ ...snapshot(0, after("R")), ...extra } as SmartCubeEvent);
    send({ type: "FACELETS", timestamp: 1, source: "moves", facelets: after("R") });
    send({ type: "FACELETS", timestamp: 1, facelets: after("R") });
    send({ type: "GYRO", timestamp: 2, quaternion: { x: 0, y: 0.6, z: 0, w: 0.8, ...extra }, velocity: { x: 1, y: 2, z: 3, ...extra } });
    send({ type: "GYRO", timestamp: 2, quaternion: { x: 0, y: 0, z: 0, w: 1 } });
    send({ type: "BATTERY", timestamp: 3, batteryLevel: 80, ...extra } as SmartCubeEvent);
    const at = (seq: number, hostReceivedMs: number, deviceMs: number | null = null) => ({ seq: seq + 2, hostReceivedMs, deviceMs });
    const facelets = after("R");
    expect(events).toStrictEqual([
      { type: "move", ...at(0, 1200, 50), move: "R'", hostMoveMs: 1000, deviceSerial: 0x1ff },
      { type: "move", ...at(1, 1100), move: "U", hostMoveMs: null, deviceSerial: 12 },
      { type: "move", ...at(2, 1000, 50), move: "F", hostMoveMs: 1000, deviceSerial: null },
      { type: "facelets", ...at(3, 1000), facelets, source: "device", deviceSerial: 0 },
      { type: "facelets", ...at(4, 1), facelets, source: "accumulated", deviceSerial: null },
      { type: "facelets", ...at(5, 1), facelets, source: "unknown", deviceSerial: null },
      { type: "gyro", ...at(6, 2), quaternion: { x: 0, y: 0.6, z: 0, w: 0.8 }, angularVelocity: { x: 1, y: 2, z: 3 } },
      { type: "gyro", ...at(7, 2), quaternion: { x: 0, y: 0, z: 0, w: 1 }, angularVelocity: null },
      { type: "battery", ...at(8, 3), percent: 80 },
    ]);
  });

  test("hardware details update info, and leave out names", async () => {
    const { device, events, send } = await connected();
    const before = device.info;
    send({ type: "HARDWARE", timestamp: 5, hardwareName: HARDWARE_NAME, hardwareVersion: "1.12", softwareVersion: HARDWARE_NAME, gyroSupported: false });
    expect(events.at(-1)).toStrictEqual({ type: "info", seq: 2, hostReceivedMs: 5, deviceMs: null, info: device.info });
    expect(device.info).toMatchObject({ hardwareVersion: "1.12", softwareVersion: null, capabilities: { gyro: false } });
    expect(before).toMatchObject({ hardwareVersion: null, capabilities: { gyro: true } });
    // Gen4 repeats it once it has seen the gyro.
    send({ type: "HARDWARE", timestamp: 6, softwareVersion: "2.3", gyroSupported: true });
    expect(device.info).toMatchObject({ hardwareVersion: "1.12", softwareVersion: "2.3", capabilities: { gyro: true } });
  });

  test("data that makes no sense is reported, not guessed", async () => {
    const { events, send } = await connected();
    events.length = 0;
    send(move(1, "U2"));
    send(snapshot(1, NAME));
    send({ type: "BATTERY", timestamp: 1, batteryLevel: NaN });
    send({ type: "GYRO", timestamp: 1, quaternion: { x: NaN, y: 0, z: 0, w: 0 } });
    send({ type: "GYRO", timestamp: 1, quaternion: { x: NaN, y: 0, z: 0, w: 0 } });
    expect(events.map((event) => event.type === "error" && event.code)).toEqual(Array(4).fill("unexpected-data"));
  });

  test.each([NaN, Infinity, -Infinity])("%s never gets into an event", async (bad) => {
    const { device, events, send } = await connected();
    const facelets = after();
    const q = { x: 0, y: 0, z: 0, w: 1 };
    const sent = (...given: SmartCubeEvent[]) => {
      const from = events.length;
      given.forEach(send);
      return events.slice(from);
    };
    // Null where the contract allows it.
    expect(sent(move(bad, "R", { localTimestamp: bad, cubeTimestamp: bad }))).toMatchObject([
      { type: "move", deviceSerial: null, hostMoveMs: null, deviceMs: null },
    ]);
    expect(sent(snapshot(bad, facelets))).toMatchObject([{ type: "facelets", deviceSerial: null }]);
    for (const axis of ["x", "y", "z"]) {
      const velocity = { x: 1, y: 1, z: 1, [axis]: bad };
      expect(sent({ type: "GYRO", timestamp: 1, quaternion: q, velocity })).toMatchObject([{ type: "gyro", angularVelocity: null }]);
    }
    // Otherwise the event is dropped, with an error.
    const dropped: SmartCubeEvent[] = [
      move(1, "R", { timestamp: bad }),
      { ...snapshot(1, facelets), timestamp: bad },
      { type: "BATTERY", timestamp: bad, batteryLevel: 50 },
      { type: "BATTERY", timestamp: 1, batteryLevel: bad },
      { type: "HARDWARE", timestamp: bad, hardwareVersion: "1.2" },
    ];
    for (const event of dropped) expect(sent(event)).toMatchObject([{ type: "error", code: "unexpected-data" }]);
    // Gyro samples too, but with one error per connection.
    const gyro = ["x", "y", "z", "w"].map((axis): SmartCubeEvent => ({ type: "GYRO", timestamp: 1, quaternion: { ...q, [axis]: bad } }));
    expect(sent({ type: "GYRO", timestamp: bad, quaternion: q }, ...gyro)).toMatchObject([{ type: "error", code: "unexpected-data" }]);
    // A lost connection must be reported whatever its time.
    expect(sent({ type: "DISCONNECT", timestamp: bad })).toMatchObject([{ type: "connection", reason: "lost" }]);
    expect(device.status).toBe("disconnected");
    expect(JSON.parse(JSON.stringify(events))).toStrictEqual(events);
  });

  test("commands", async () => {
    const { device, events, connection } = await connected({
      capabilities: { gyroscope: true, battery: false, facelets: true, hardware: true, reset: true },
    });
    expect(await device.send("requestFacelets")).toEqual({ status: "sent" });
    expect(await device.send("requestInfo")).toEqual({ status: "sent" });
    expect(await device.send("requestBattery")).toEqual({ status: "unsupported" });
    expect(connection.sendCommand.mock.calls).toEqual([[{ type: "REQUEST_FACELETS" }], [{ type: "REQUEST_HARDWARE" }]]);
    connection.sendCommand.mockRejectedValue(new Error(`${NAME} ${MAC}`));
    expect(await device.send("requestFacelets")).toEqual({ status: "failed", message: expect.stringContaining("could not be sent") });
    expect(story(events).at(-1)).toBe("command-failed");
    const pending = device.send("requestFacelets");
    await device.disconnect();
    expect(await pending).toEqual({ status: "not-connected" });
    expect(await device.send("requestFacelets")).toEqual({ status: "not-connected" });
    expect(story(events).at(-1)).toBe("requested");
  });

  test("a listener that disconnects or throws does not disturb the others", async () => {
    const { device, send } = await connected();
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    device.subscribe(() => {
      throw new Error("synthetic");
    });
    device.subscribe((event) => {
      if (event.type === "move") void device.disconnect();
    });
    const last: DeviceEvent[] = [];
    device.subscribe((event) => last.push(event));
    send(move(1, "R"));
    expect(story(last)).toEqual(["move", "requested"]);
    expect(last.map(({ seq }) => seq)).toEqual([2, 3]);
    expect(report).toHaveBeenCalledTimes(2);
    report.mockRestore();
  });
});

describe("ending and reconnecting", () => {
  test("on request, once, even if the library cannot", async () => {
    const { device, events, connection } = await connected();
    connection.disconnect.mockRejectedValue(new Error("synthetic"));
    await device.disconnect();
    await device.disconnect();
    expect(story(events)).toEqual(["connecting", "connected", "requested"]);
    expect(device).toMatchObject({ status: "disconnected", info: null, name: null });
    expect(connection.disconnect).toHaveBeenCalledTimes(1);
    expect(gatt.disconnect).toHaveBeenCalledTimes(1);
  });

  test.each(["DISCONNECT", "completion"])("lost, told by %s", async (how) => {
    const { device, events, send, complete } = await connected();
    if (how === "DISCONNECT") send({ type: "DISCONNECT", timestamp: 9 });
    complete();
    expect(story(events)).toEqual(["connecting", "connected", "lost"]);
    expect(device.status).toBe("disconnected");
  });

  test("late events from the old connection are dropped, and seq keeps rising", async () => {
    const old = await connected();
    const { device, events } = old;
    old.send({ type: "DISCONNECT", timestamp: 9 });
    old.send(move(1, "R"));
    const { call } = start(device);
    old.send(move(2, "R"));
    call.choose();
    const fresh = fakeConnection();
    call.finish(fresh.connection);
    await settle();
    old.send(move(3, "R"));
    old.send({ type: "DISCONNECT", timestamp: 9 });
    old.complete();
    fresh.send(move(1, "U"));
    expect(story(events)).toEqual(["connecting", "connected", "lost", "connecting", "connected", "move"]);
    expect(events.map(({ seq }) => seq)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(events.at(-1)).toMatchObject({ move: "U" });
  });

  test("the old connection's slow clean-up cannot disconnect the new one", async () => {
    const old = await connected();
    await old.device.disconnect();
    const { call } = start(old.device);
    call.choose();
    call.finish(fakeConnection().connection);
    await settle();
    gatt.disconnect.mockClear();
    old.call.device!.gatt.disconnect();
    expect(gatt.disconnect).not.toHaveBeenCalled();
    await old.device.disconnect();
    expect(gatt.disconnect).toHaveBeenCalledTimes(1);
  });
});

describe("with the tracker", () => {
  async function tracked() {
    const setup = await connected();
    let tracking = setup.events.reduce(track, startTracking(cube));
    setup.device.subscribe((event) => (tracking = track(tracking, event)));
    const state = () => ({ ...tracking, state: tracking.state && toFacelets(tracking.state), memory: null });
    return { ...setup, state };
  }

  test("a lost move, then recovered late, then confirmed", async () => {
    const { send, state } = await tracked();
    send(snapshot(10, after()));
    send(move(11, "R"));
    send(move(13, "F"));
    expect(state()).toMatchObject({ status: "lost", reason: "missing-moves", missedMoves: 1, state: after("R") });
    send(move(12, "U", { localTimestamp: null, cubeTimestamp: null }));
    expect(state()).toMatchObject({ status: "lost", missedMoves: 0, state: after("R", "U", "F") });
    send(snapshot(13, after("R", "U", "F")));
    expect(state()).toMatchObject({ status: "synced", snapshotMatched: true, discontinuities: 0 });
  });

  test("a duplicated move counts once", async () => {
    const { send, state } = await tracked();
    send(snapshot(10, after()));
    for (const event of [move(11, "R"), move(11, "R"), move(12, "U"), move(11, "R")]) send(event);
    expect(state()).toMatchObject({ status: "synced", serial: 12, state: after("R", "U") });
  });

  test("serials wrap, with 16-bit live and 8-bit recovered values", async () => {
    const { send, state } = await tracked();
    send(snapshot(0x1fe, after()));
    for (const event of [move(0x1ff, "R"), move(0, "U"), move(0x201, "F")]) send(event);
    expect(state()).toMatchObject({ status: "synced", serial: 1, state: after("R", "U", "F") });
  });

  test("a snapshot before a recovered move it includes", async () => {
    const { send, state } = await tracked();
    send(snapshot(10, after()));
    send(snapshot(12, after("R", "U")));
    expect(state()).toMatchObject({ status: "synced", missedMoves: 2 });
    send(move(11, "R", { localTimestamp: null }));
    send(move(12, "U", { localTimestamp: null }));
    expect(state()).toMatchObject({ status: "synced", missedMoves: 0, discontinuities: 0, state: after("R", "U") });
  });

  test("a mismatched snapshot, and one that is not a cube", async () => {
    const { send, state } = await tracked();
    send(snapshot(10, after()));
    send(move(11, "R"));
    send(snapshot(11, after("L")));
    expect(state()).toMatchObject({ reason: "snapshot-mismatch", snapshotMatched: false, discontinuities: 1, state: after("L") });
    send(snapshot(11, "U".repeat(54)));
    expect(state()).toMatchObject({ status: "lost", reason: "invalid-facelets" });
  });

  test("an unknown turn is noticed as a gap", async () => {
    const { send, state } = await tracked();
    send(snapshot(10, after()));
    send(move(11, "M"));
    send(move(12, "R"));
    expect(state()).toMatchObject({ status: "lost", missedMoves: 1 });
  });
});

test("no event, error or progress text holds an address or name, whatever the library puts in its own", async () => {
  const secrets = `${MAC} ${NAME} ${HARDWARE_NAME}`;
  const seen: unknown[] = [];
  const note = (error: Error) => seen.push(error.name, error.message, String(error.cause), String(error.stack));
  const messages = [
    secrets,
    `${secrets} doesn't match any registered smartcube protocol`,
    `Unable to determine cube MAC address ${secrets}`,
    `Timed out. Check the MAC ${secrets}`,
    `adapter ${secrets}`,
    `denied ${secrets}`,
    `not supported ${secrets}`,
  ];
  for (const name of ["Error", "NotFoundError", "NetworkError", "SecurityError"]) {
    for (const message of messages) {
      for (const stage of ["chooser", "library", "library, address entered"]) {
        const { device, events } = setUp();
        const requestMac = async () => MAC;
        const done = device.connect({ requestMac, onProgress: (text) => seen.push(text) }).catch(note);
        const call = calls.at(-1)!;
        call.options.onStatus?.(message);
        const error = Object.assign(new Error(message), { name });
        if (stage === "chooser") call.refuse(error);
        else {
          call.choose();
          await settle();
          if (stage !== "library") await call.options.macAddressProvider!(call.device as never, true);
          call.fail(error);
        }
        await done;
        expect(device.status).toBe("disconnected");
        seen.push(events);
      }
    }
  }

  const { device, events, send, connection } = await connected();
  const extra = { deviceMAC: MAC, deviceName: NAME, hardwareName: HARDWARE_NAME };
  const all: SmartCubeEvent[] = [
    move(1, "R"),
    move(2, secrets),
    snapshot(1, after()),
    snapshot(2, secrets),
    { type: "GYRO", timestamp: 1, quaternion: { x: 0, y: 0, z: 0, w: 1 } },
    { type: "BATTERY", timestamp: 1, batteryLevel: 1 },
    { type: "HARDWARE", timestamp: 1, hardwareVersion: MAC, softwareVersion: NAME, productDate: secrets },
    { type: "DISCONNECT", timestamp: 1 },
  ];
  connection.sendCommand.mockRejectedValue(new Error(secrets));
  seen.push(await device.send("requestFacelets"));
  for (const event of all) send({ ...event, ...extra });
  expect(new Set(events.map(({ type }) => type))).toEqual(
    new Set(["connection", "error", "move", "facelets", "gyro", "battery", "info"]),
  );
  seen.push(events);

  const text = JSON.stringify(seen);
  expect(text.length).toBeGreaterThan(5000);
  expect(text).not.toMatch(/AA:BB|AABB|EE:?FF|GAN-synthetic|GANhw/i);
});
