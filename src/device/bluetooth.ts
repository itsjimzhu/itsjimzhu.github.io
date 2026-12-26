/**
 * A real cube over Bluetooth. This is the only file that knows the Bluetooth library.
 *
 * - It reports what the library says and judges nothing: device/tracker.ts does that.
 * - Library events are copied field by field, and library error texts are never shown,
 *   because either can hold the MAC address or a name that contains part of it.
 * - The library cannot be cancelled, and cleans up by disconnecting the cube, up to
 *   many seconds later. `Link` below keeps that away from a newer connection.
 */
import { connectSmartCube, type ConnectSmartCubeOptions, type SmartCubeConnection, type SmartCubeEvent } from "smartcube-web-bluetooth";
import { isQuarterTurn } from "../cube/moves";
import type {
  CommandResult,
  ConnectionStatus,
  ConnectOptions,
  CubeCommand,
  CubeDevice,
  DeviceEvent,
  DeviceInfo,
  ErrorEvent,
} from "./types";

interface EventStream {
  subscribe(observer: {
    next: (event: SmartCubeEvent) => void;
    error: (error: unknown) => void;
    complete: () => void;
  }): { unsubscribe(): void };
}

/** The part of a library connection used here. It leaves out the MAC address. */
export type LibraryConnection = Pick<
  SmartCubeConnection,
  "deviceName" | "protocol" | "capabilities" | "sendCommand" | "disconnect"
> & { events$: EventStream };

/** `connectSmartCube`, or a stand-in for tests. */
export type Library = (options: ConnectSmartCubeOptions) => Promise<LibraryConnection>;

/** An event before `seq` is added. Our own events also leave out the times. */
type Unnumbered<E = DeviceEvent> = E extends DeviceEvent
  ? Omit<E, "seq" | "hostReceivedMs" | "deviceMs"> & { hostReceivedMs?: number; deviceMs?: number | null }
  : never;

interface Attempt {
  link: Link;
  over: boolean;
  /** Tells the library to stop, where it listens. */
  abort: AbortController;
  options: ConnectOptions;
  isRetry: boolean;
  asked: boolean;
  enteredMac: boolean;
  /** The library has set up the cube and is waiting for data it can read. */
  checking: boolean;
  stopListening: () => void;
  resolve: () => void;
  reject: (error: Error) => void;
}

interface Session {
  link: Link;
  over: boolean;
  connection: LibraryConnection;
  subscription: { unsubscribe(): void } | null;
  reportedBadGyro: boolean;
}

const LIBRARY_COMMANDS = {
  requestFacelets: "REQUEST_FACELETS",
  requestBattery: "REQUEST_BATTERY",
  requestInfo: "REQUEST_HARDWARE",
} as const;

const CHECKING = "Verifying connection…";

/** Library progress texts, and ours. Others are dropped, in case they hold an address. */
const PROGRESS: Record<string, string> = {
  "Select your cube…": "Choose your cube",
  "Reading advertisements…": "Listening for the cube",
  "Connecting…": "Connecting to the cube",
  [CHECKING]: "Checking the cube's data",
};

export class BluetoothCube implements CubeDevice {
  readonly kind = "bluetooth";
  #library: Library;
  #status: ConnectionStatus = "disconnected";
  #info: DeviceInfo | null = null;
  #name: string | null = null;
  #attempt: Attempt | null = null;
  #session: Session | null = null;
  /** The last attempt used an address the user entered, and failed. */
  #enteredMacFailed = false;
  #seq = 0;
  #queue: DeviceEvent[] = [];
  #delivering = false;
  #listeners = new Set<(event: DeviceEvent) => void>();

  constructor(library: Library = connectSmartCube) {
    this.#library = library;
  }

  get status() {
    return this.#status;
  }

  get info() {
    return this.#info;
  }

  get name() {
    return this.#name;
  }

  /** Not `async`, and nothing may be awaited before the library: the chooser needs the click. */
  connect(options: ConnectOptions = {}): Promise<void> {
    if (options.signal?.aborted) return Promise.reject(abortError());
    if (this.#status !== "disconnected") {
      return Promise.reject(new Error("The cube is already connected or connecting."));
    }
    return new Promise((resolve, reject) => {
      const cancel = () => this.#endAttempt(attempt, null);
      const attempt: Attempt = {
        link: new Link(() => this.#lostWhileChecking(attempt)),
        over: false,
        abort: new AbortController(),
        options,
        isRetry: this.#enteredMacFailed,
        asked: false,
        enteredMac: false,
        checking: false,
        stopListening: () => options.signal?.removeEventListener("abort", cancel),
        resolve,
        reject,
      };
      options.signal?.addEventListener("abort", cancel);
      this.#attempt = attempt;
      this.#enteredMacFailed = false;
      this.#status = "connecting";
      this.#emit({ type: "connection", status: "connecting", info: null, reason: null });
      // A listener may have cancelled already.
      if (!attempt.over) void this.#run(attempt);
    });
  }

  async disconnect(): Promise<void> {
    if (this.#attempt) this.#endAttempt(this.#attempt, null);
    else if (this.#session) this.#endSession(this.#session, "requested");
  }

  async send(command: CubeCommand): Promise<CommandResult> {
    const session = this.#session;
    if (!session || !this.#info) return { status: "not-connected" };
    if (!this.#info.capabilities.commands[command]) return { status: "unsupported" };
    try {
      await session.connection.sendCommand({ type: LIBRARY_COMMANDS[command] });
      return { status: "sent" };
    } catch {
      if (session.over) return { status: "not-connected" };
      const message = "The request could not be sent to the cube. Try again.";
      this.#emit({ type: "error", code: "command-failed", message });
      return { status: "failed", message };
    }
  }

  subscribe(listener: (event: DeviceEvent) => void): () => void {
    // Wrapped, so that subscribing the same function twice gives two subscriptions.
    const entry = (event: DeviceEvent) => listener(event);
    this.#listeners.add(entry);
    return () => void this.#listeners.delete(entry);
  }

  async #run(attempt: Attempt) {
    let connection: LibraryConnection;
    forgetAddresses();
    try {
      // Everything up to the chooser runs before this first `await`.
      connection = await attempt.link.open(this.#library, {
        signal: attempt.abort.signal,
        onStatus: (message) => {
          if (message === CHECKING) attempt.checking = true;
          this.#progress(attempt, PROGRESS[message]);
        },
        macAddressProvider: (device, isLastCall) => this.#findMac(attempt, device.name, isLastCall),
      });
    } catch (error) {
      if (attempt.link.chooserClosed) this.#endAttempt(attempt, null);
      else this.#endAttempt(attempt, explain(error, attempt));
      return;
    } finally {
      forgetAddresses();
    }
    if (attempt.over) discard(connection);
    else this.#startSession(attempt, connection);
  }

  #progress(attempt: Attempt, message: string | undefined) {
    if (!message || attempt.over) return;
    try {
      attempt.options.onProgress?.(message);
    } catch (error) {
      console.error(error);
    }
  }

  /**
   * The library asks twice: before listening for the address itself, which takes about
   * 5 s, and again if it did not hear it. Only the second is worth asking the user.
   */
  async #findMac(attempt: Attempt, deviceName: string | undefined, isLastCall = false): Promise<string | null> {
    const { requestMac } = attempt.options;
    if (!isLastCall) this.#progress(attempt, "Listening for the cube's address");
    if (!isLastCall || attempt.over || attempt.asked || !requestMac) return null;
    attempt.asked = true;
    let entered: string | null;
    try {
      entered = await requestMac({ deviceName: deviceName || null, isRetry: attempt.isRetry });
    } catch {
      this.#endAttempt(attempt, withCode("The cube's Bluetooth address could not be asked for. Try again.", "address-prompt-failed"));
      return null;
    }
    if (attempt.over) return null;
    if (entered === null) {
      this.#endAttempt(attempt, null);
      return null;
    }
    attempt.enteredMac = true;
    const digits = entered.replace(/[\s:.-]/g, "").toUpperCase();
    if (!/^[0-9A-F]{12}$/.test(digits)) {
      this.#endAttempt(attempt, withCode("That is not a Bluetooth address. It has six pairs of digits or letters A to F.", "not-an-address"));
      return null;
    }
    return digits.match(/../g)!.join(":");
  }

  /** Otherwise the library would wait 10 s for data, then blame the address. */
  #lostWhileChecking(attempt: Attempt) {
    if (!attempt.checking || attempt.over) return;
    attempt.enteredMac = false; // It was not proved wrong, so the next attempt is not a retry.
    this.#endAttempt(
      attempt,
      withCode("The cube disconnected while its data was being checked. Turn a side to wake it, keep it close and try again.", "lost-while-checking"),
    );
  }

  /** `problem` is null if the attempt was cancelled. */
  #endAttempt(attempt: Attempt, problem: string | null) {
    if (attempt.over) return;
    attempt.over = true;
    attempt.stopListening();
    this.#attempt = null;
    this.#status = "disconnected";
    this.#enteredMacFailed = problem !== null && attempt.enteredMac;
    attempt.link.close();
    attempt.abort.abort();
    if (problem === null) {
      this.#emit({ type: "connection", status: "disconnected", info: null, reason: "cancelled" });
      attempt.reject(abortError());
    } else {
      this.#emit(
        { type: "error", code: "connection-failed", message: problem },
        { type: "connection", status: "disconnected", info: null, reason: "failed" },
      );
      attempt.reject(new Error(problem));
    }
  }

  #startSession(attempt: Attempt, connection: LibraryConnection) {
    const session: Session = {
      link: attempt.link,
      over: false,
      connection,
      subscription: null,
      reportedBadGyro: false,
    };
    attempt.over = true;
    attempt.stopListening();
    this.#attempt = null;
    this.#session = session;
    this.#status = "connected";
    this.#name = connection.deviceName || null;
    this.#info = describe(connection);
    this.#emit({ type: "connection", status: "connected", info: this.#info, reason: null });
    if (!session.over) {
      const lost = () => this.#endSession(session, "lost");
      session.subscription = connection.events$.subscribe({
        next: (event) => this.#receive(session, event),
        error: lost,
        complete: lost,
      });
      // It may have ended while subscribing.
      if (session.over) session.subscription.unsubscribe();
    }
    attempt.resolve();
  }

  #endSession(session: Session, reason: "requested" | "lost") {
    if (session.over) return;
    session.over = true;
    session.subscription?.unsubscribe();
    this.#session = null;
    this.#status = "disconnected";
    this.#info = null;
    this.#name = null;
    discard(session.connection);
    session.link.close();
    this.#emit({ type: "connection", status: "disconnected", info: null, reason });
  }

  /**
   * Never spread `event`: see Privacy in types.ts. Never pass on NaN or infinity: JSON
   * saves them as null, so a capture could not be loaded.
   */
  #receive(session: Session, event: SmartCubeEvent) {
    if (session.over || !this.#info) return;
    if (event.type === "DISCONNECT") return this.#endSession(session, "lost");
    const timed = Number.isFinite(event.timestamp);
    const hostReceivedMs = timed ? event.timestamp : hostNow();
    const unexpected = (message: string): Unnumbered<ErrorEvent> => {
      return { type: "error", hostReceivedMs, code: "unexpected-data", message };
    };
    if (!timed && event.type !== "GYRO") return this.#emit(unexpected("The cube's data came without a usable time."));

    switch (event.type) {
      case "MOVE": {
        const { move } = event;
        // Leaving it out shows as a gap in the serials, so the tracker notices.
        if (!isQuarterTurn(move)) return this.#emit(unexpected("The cube reported a turn that this app does not know."));
        return this.#emit({
          type: "move",
          hostReceivedMs,
          deviceMs: numberOrNull(event.cubeTimestamp),
          move,
          hostMoveMs: numberOrNull(event.localTimestamp),
          deviceSerial: numberOrNull(event.serial),
        });
      }
      case "FACELETS": {
        const { facelets, source, serial } = event;
        // Impossible states are passed on for the tracker to judge, but not other text.
        if (!/^[URFDLB]+$/.test(facelets)) return this.#emit(unexpected("The cube reported a state that cannot be read."));
        return this.#emit({
          type: "facelets",
          hostReceivedMs,
          facelets,
          source: source === "device" ? "device" : source === "moves" ? "accumulated" : "unknown",
          // The library's Gen1 driver gives every snapshot serial 0, whatever its moves say.
          deviceSerial: session.connection.protocol.id === "gan-gen1" ? null : numberOrNull(serial),
        });
      }
      case "GYRO": {
        const { quaternion: q, velocity: v } = event;
        if (!timed || ![q.x, q.y, q.z, q.w].every(Number.isFinite)) {
          // Samples come many times a second, so say it once per connection.
          if (session.reportedBadGyro) return;
          session.reportedBadGyro = true;
          return this.#emit(unexpected("The cube reported a rotation that cannot be read."));
        }
        return this.#emit({
          type: "gyro",
          hostReceivedMs,
          quaternion: { x: q.x, y: q.y, z: q.z, w: q.w },
          angularVelocity: v && [v.x, v.y, v.z].every(Number.isFinite) ? { x: v.x, y: v.y, z: v.z } : null,
        });
      }
      case "BATTERY": {
        const percent = event.batteryLevel;
        if (!(percent >= 0 && percent <= 100)) return this.#emit(unexpected("The cube reported a battery level that cannot be read."));
        return this.#emit({ type: "battery", hostReceivedMs, percent });
      }
      case "HARDWARE": {
        const { capabilities } = describe(session.connection);
        this.#info = {
          ...this.#info,
          hardwareVersion: versionOrNull(event.hardwareVersion) ?? this.#info.hardwareVersion,
          softwareVersion: versionOrNull(event.softwareVersion) ?? this.#info.softwareVersion,
          // Gen3 and Gen4 say it only here: their `capabilities` always claim a gyro.
          capabilities: { ...capabilities, gyro: event.gyroSupported ?? capabilities.gyro },
        };
        return this.#emit({ type: "info", hostReceivedMs, info: this.#info });
      }
    }
  }

  /**
   * A listener can cause more events, by disconnecting for example. They wait their
   * turn, so that every listener gets all events in order.
   */
  #emit(...events: Unnumbered[]) {
    for (const event of events) {
      const numbered = { hostReceivedMs: hostNow(), deviceMs: null, ...event, seq: this.#seq++ };
      this.#queue.push(numbered as DeviceEvent);
    }
    if (this.#delivering) return;
    this.#delivering = true;
    for (let event = this.#queue.shift(); event; event = this.#queue.shift()) {
      for (const listener of [...this.#listeners]) {
        if (!this.#listeners.has(listener)) continue;
        try {
          listener(event);
        } catch (error) {
          console.error(error);
        }
      }
    }
    this.#delivering = false;
  }
}

/** Which link may disconnect each device. The browser gives the same object every time. */
const owners = new WeakMap<BluetoothDevice, Link>();

/**
 * One attempt's hold on the Bluetooth device, and that of the connection it leads to.
 *
 * The library gets a stand-in for the device. Closing the link disconnects the cube at
 * once and makes the stand-in useless, so whatever the library still does for this
 * attempt cannot touch the cube, or a newer connection to it.
 */
class Link {
  /** The user closed the browser's chooser without choosing. */
  chooserClosed = false;
  #device: BluetoothDevice | null = null;
  #closed = new AbortController();
  /** The library itself is disconnecting. */
  #leaving = false;
  #onLost: () => void;

  /** `onLost` is called when the cube disconnects and the library did not ask for it. */
  constructor(onLost: () => void) {
    this.#onLost = onLost;
  }

  get hasDevice() {
    return this.#device !== null;
  }

  /**
   * Calls the library, which asks the browser for a device before its first `await`.
   * `requestDevice` is replaced only for that moment: the library has no other way to
   * be given a device.
   */
  open(library: Library, options: ConnectSmartCubeOptions): Promise<LibraryConnection> {
    const { bluetooth } = navigator;
    const original = Object.getOwnPropertyDescriptor(bluetooth, "requestDevice");
    const requestDevice = bluetooth.requestDevice.bind(bluetooth);
    Object.defineProperty(bluetooth, "requestDevice", {
      configurable: true,
      value: (filters: RequestDeviceOptions) => this.#choose(() => requestDevice(filters)),
    });
    try {
      return library(options);
    } finally {
      if (original) Object.defineProperty(bluetooth, "requestDevice", original);
      else Reflect.deleteProperty(bluetooth, "requestDevice");
    }
  }

  close() {
    if (this.#closed.signal.aborted) return;
    this.#closed.abort();
    if (this.#device) this.#release(this.#device);
  }

  async #choose(requestDevice: () => Promise<BluetoothDevice>): Promise<BluetoothDevice> {
    this.#throwIfClosed();
    let device: BluetoothDevice;
    try {
      device = await requestDevice();
    } catch (error) {
      this.chooserClosed = isChooserClosed(error);
      throw error;
    }
    this.#throwIfClosed();
    this.#device = device;
    owners.set(device, this);
    const lost = () => {
      if (!this.#leaving) this.#onLost();
    };
    device.addEventListener("gattserverdisconnected", lost, { signal: this.#closed.signal });
    return this.#standIn(device, { gatt: device.gatt && this.#gattStandIn(device, device.gatt) }, {
      // The browser listens once per device, so stopping late would stop a newer attempt too.
      watchAdvertisements: (options?: WatchAdvertisementsOptions) => {
        const signals = [this.#closed.signal, ...(options?.signal ? [options.signal] : [])];
        return device.watchAdvertisements({ signal: AbortSignal.any(signals) });
      },
    });
  }

  #gattStandIn(device: BluetoothDevice, gatt: BluetoothRemoteGATTServer): BluetoothRemoteGATTServer {
    const isClosed = () => this.#closed.signal.aborted;
    const standIn: BluetoothRemoteGATTServer = this.#standIn(
      gatt,
      {
        get connected() {
          return !isClosed() && gatt.connected;
        },
      },
      {
        connect: async () => {
          this.#throwIfClosed();
          this.#leaving = false;
          await gatt.connect();
          // Closing may have been too early to stop this.
          if (isClosed()) this.#release(device);
          this.#throwIfClosed();
          return standIn;
        },
        disconnect: () => {
          if (isClosed()) return;
          this.#leaving = true;
          gatt.disconnect();
        },
        getPrimaryService: async (service: BluetoothServiceUUID) => {
          this.#throwIfClosed();
          return gatt.getPrimaryService(service);
        },
        getPrimaryServices: async (service?: BluetoothServiceUUID) => {
          this.#throwIfClosed();
          return service === undefined ? gatt.getPrimaryServices() : gatt.getPrimaryServices(service);
        },
      },
    );
    return standIn;
  }

  /** `target` with some values and methods replaced. A missing method stays missing. */
  #standIn<T extends object>(target: T, values: object, methods: Record<string, unknown>): T {
    return new Proxy(target, {
      get: (_, key) => {
        if (key in values) return Reflect.get(values, key);
        // Browser objects reject calls and reads through a proxy, so use the real one.
        const value = Reflect.get(target, key, target);
        if (typeof value !== "function") return value;
        return Object.hasOwn(methods, key) ? methods[key as string] : value.bind(target);
      },
      set: (_, key, value) => Reflect.set(target, key, value, target),
    });
  }

  #release(device: BluetoothDevice) {
    if (owners.get(device) !== this) return;
    try {
      device.gatt?.disconnect();
    } catch {
      // It was not connected.
    }
  }

  #throwIfClosed() {
    if (this.#closed.signal.aborted) throw abortError();
  }
}

/** Lets the library tidy up after itself. `Link` is what disconnects the cube. */
function discard(connection: LibraryConnection) {
  try {
    connection.disconnect().catch(() => {});
  } catch {
    // Nothing more can be done.
  }
}

/**
 * Removes the library's own copies of addresses. It files them under an id that Chrome
 * changes at every restart, so they pile up. It would also use one without asking, and
 * then `isRetry` could not tell that it was wrong. `requestMac` is the only source.
 */
function forgetAddresses() {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) if (key?.startsWith("smartcube-ble-mac:")) localStorage.removeItem(key);
  } catch {
    // Storage is blocked, so the library could not store anything either.
  }
}

function describe({ protocol, capabilities }: LibraryConnection): DeviceInfo {
  return {
    kind: "bluetooth",
    protocol: protocol.id,
    hardwareVersion: null,
    softwareVersion: null,
    capabilities: {
      gyro: capabilities.gyroscope,
      battery: capabilities.battery,
      commands: {
        requestFacelets: capabilities.facelets,
        requestBattery: capabilities.battery,
        requestInfo: capabilities.hardware,
      },
    },
  };
}

/** The same clock as the library's `timestamp`, which is also rounded down. */
function hostNow(): number {
  return Math.floor(performance.now());
}

function numberOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Only versions such as "1.12": other text could hold part of a name or address. */
function versionOrNull(version: string | undefined): string | null {
  return version !== undefined && /^\d{1,3}(\.\d{1,3}){1,3}$/.test(version) ? version : null;
}

function abortError(): DOMException {
  return new DOMException("Connecting was cancelled.", "AbortError");
}

function nameAndMessage(error: unknown): { name: string; message: string } {
  const { name, message } = (error ?? {}) as { name?: unknown; message?: unknown };
  return { name: String(name), message: String(message) };
}

/** Chrome uses "NotFoundError" for closing the chooser, but also for real problems. */
function isChooserClosed(error: unknown): boolean {
  const { name, message } = nameAndMessage(error);
  return name === "NotFoundError" && !/adapter|available|support|disabled|denied|permission|exist/i.test(message);
}

/** A message with a short code that the user can quote. Both must be fixed texts. */
function withCode(message: string, code: string): string {
  return `${message} (Code: ${code})`;
}

/** The only error names that may be shown. Any other could be made of anything. */
const SAFE_NAMES = new Set([
  "AbortError",
  "InvalidModificationError",
  "InvalidStateError",
  "NetworkError",
  "NotAllowedError",
  "NotFoundError",
  "NotSupportedError",
  "OperationError",
  "RangeError",
  "ReferenceError",
  "SecurityError",
  "TimeoutError",
  "TypeError",
  "UnknownError",
]);

/** Our own words for a failure. The library's or browser's text only picks which. */
function explain(error: unknown, { link, enteredMac }: Attempt): string {
  if (!navigator.bluetooth) return withCode("This browser cannot use Bluetooth. Use Chrome on Android or Windows.", "no-web-bluetooth");
  const { name, message } = nameAndMessage(error);
  const safeName = SAFE_NAMES.has(name) ? name : "unknown";
  if (!link.hasDevice) {
    if (/low energy/i.test(message)) return withCode("This device's Bluetooth cannot connect to a cube: it has no Bluetooth Low Energy.", "no-low-energy");
    if (/adapter/i.test(message)) return withCode("Bluetooth is off or missing. Turn it on and try again.", "bluetooth-off");
    if (/denied|permission to scan/i.test(message)) {
      return withCode("The browser is not allowed to look for Bluetooth devices. Allow it in the settings and try again.", "scan-not-allowed");
    }
    if (/support|disabled/i.test(message)) return withCode("Bluetooth is not available in this browser.", "bluetooth-disabled");
    const code = `chooser-${safeName}`;
    if (name === "SecurityError") return withCode("The browser blocked the Bluetooth chooser. Press the connect button again.", code);
    return withCode("The Bluetooth chooser did not work. Try again.", code);
  }
  if (/registered smartcube protocol|target BLE services/i.test(message)) {
    return withCode("This device is not a cube that the app supports.", "unsupported-cube");
  }
  if (/\bMAC\b/.test(message)) {
    if (enteredMac) {
      return withCode("The cube's data could not be read. The Bluetooth address may be wrong. Check it and try again.", "wrong-address");
    }
    if (/unable to determine/i.test(message)) return withCode("The cube's Bluetooth address could not be found.", "address-not-found");
    return withCode("The cube's data could not be read. Try again, and enter its Bluetooth address if asked.", "unreadable-data");
  }
  const code = /GATT connection timeout/i.test(message) ? "timeout" : safeName;
  if (code === "timeout" || code === "NetworkError") {
    return withCode("Could not connect to the cube. Turn a side to wake it, keep it close and try again.", code);
  }
  return withCode("The cube was found, but setting up the connection failed. Try again.", code);
}
