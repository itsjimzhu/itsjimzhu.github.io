/**
 * A made-up GAN cube behind a made-up `navigator.bluetooth`, for running the real
 * Bluetooth library in tests. Everything here is synthetic. Packet layouts come from
 * the library's source, so this shows how the library behaves, not how a cube does.
 */
import type { QuarterTurn } from "../src/cube/moves";
import { applyMove, solvedState, toFacelets, type KPuzzle } from "../src/cube/state";
import { StrictEventTarget } from "./fake-browser";

/** Synthetic. */
export const FAKE_MAC = "AA:BB:CC:DD:EE:FF";
export const FAKE_NAME = "GAN-synthetic-EEFF";

interface Encrypter {
  encrypt(data: Uint8Array): Uint8Array;
  decrypt(data: Uint8Array): Uint8Array;
}
interface LibraryInternals {
  GanGen2CubeEncrypter: new (key: Uint8Array, iv: Uint8Array, salt: Uint8Array) => Encrypter;
  GAN_ENCRYPTION_KEYS: { key: number[]; iv: number[] }[];
}

// Not exported by the library. A glob keeps `tsc` from checking the library's source.
const internals = Object.assign(
  {},
  ...Object.values(
    import.meta.glob("../node_modules/smartcube-web-bluetooth/src/gan-cube-{encrypter,definitions}.ts", { eager: true }),
  ),
) as LibraryInternals;

const UUIDS = {
  2: {
    service: "6e400001-b5a3-f393-e0a9-e50e24dc4179",
    command: "28be4a4a-cd67-11e9-a32f-2a2ae2dbcce4",
    state: "28be4cb6-cd67-11e9-a32f-2a2ae2dbcce4",
  },
  4: {
    service: "00000010-0000-fff7-fff6-fff5fff4fff0",
    command: "0000fff5-0000-1000-8000-00805f9b34fb",
    state: "0000fff6-0000-1000-8000-00805f9b34fb",
  },
};

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

class FakeProperties {
  #write = true;
  get write() {
    return this.#write;
  }
  get writeWithoutResponse() {
    return !this.#write;
  }
}

class FakeCharacteristic extends StrictEventTarget {
  #value: DataView | null = null;
  #notifying = false;
  #properties = new FakeProperties();
  #service: FakeService;
  #cube: FakeGanCube;
  #connection: number;
  #uuid: string;

  constructor(service: FakeService, cube: FakeGanCube, connection: number, uuid: string) {
    super();
    this.#service = service;
    this.#cube = cube;
    this.#connection = connection;
    this.#uuid = uuid;
  }
  get uuid() {
    return this.#uuid;
  }
  get service() {
    return this.#service;
  }
  get properties() {
    return this.#properties;
  }
  get value() {
    return this.#value;
  }
  /** As in the browser, attributes stop working when the connection they came from ends. */
  #check() {
    if (this.#connection !== this.#cube.connection || !this.#cube.gatt.connected) {
      throw new DOMException("Synthetic: characteristic is no longer valid", "InvalidStateError");
    }
  }
  async startNotifications() {
    this.#check();
    this.#notifying = true;
    return this;
  }
  async stopNotifications() {
    this.#check();
    this.#notifying = false;
    return this;
  }
  async writeValueWithResponse(value: Uint8Array) {
    this.#check();
    this.#cube.receive(value);
  }
  /** Not in a browser: the cube sends `value`. */
  notify(value: DataView) {
    if (!this.#notifying) return;
    this.#value = value;
    this.dispatchEvent(new Event("characteristicvaluechanged"));
  }
}

class FakeService extends StrictEventTarget {
  #cube: FakeGanCube;
  #connection: number;
  constructor(cube: FakeGanCube) {
    super();
    this.#cube = cube;
    this.#connection = cube.connection;
  }
  get uuid() {
    return UUIDS[this.#cube.generation].service;
  }
  get device() {
    return this.#cube.device;
  }
  async getCharacteristic(uuid: string) {
    const characteristic = new FakeCharacteristic(this, this.#cube, this.#connection, uuid);
    if (uuid === UUIDS[this.#cube.generation].state) this.#cube.state = characteristic;
    return characteristic;
  }
}

class FakeGatt {
  #cube: FakeGanCube;
  #connected = false;
  constructor(cube: FakeGanCube) {
    this.#cube = cube;
  }
  get connected() {
    return this.#connected;
  }
  async connect() {
    if (this.#connected) return this;
    this.#cube.log.push("connect");
    await wait(this.#cube.connectMs);
    if (!this.#connected) {
      this.#connected = true;
      this.#cube.connection++;
      this.#cube.state = null;
    }
    return this;
  }
  disconnect() {
    if (!this.#connected) return;
    this.#connected = false;
    this.#cube.log.push("disconnect");
    this.#cube.device.dispatchEvent(new Event("gattserverdisconnected"));
  }
  #service() {
    if (!this.#connected) throw new DOMException(`Synthetic: ${FAKE_NAME} is disconnected`, "NetworkError");
    return new FakeService(this.#cube);
  }
  async getPrimaryServices() {
    return [this.#service()];
  }
  async getPrimaryService() {
    return this.#service();
  }
}

/** Without `watchAdvertisements`, as in Chrome with its normal settings. */
class FakeBluetoothDevice extends StrictEventTarget {
  #id = "synthetic-id";
  #name = FAKE_NAME;
  #gatt: FakeGatt;
  constructor(cube: FakeGanCube) {
    super();
    this.#gatt = new FakeGatt(cube);
  }
  get id() {
    return this.#id;
  }
  get name() {
    return this.#name;
  }
  get gatt() {
    return this.#gatt;
  }
}

/** With Chrome's experimental setting on. */
class FakeListeningDevice extends FakeBluetoothDevice {
  #watching = 0;
  /** Supported, but nothing useful is ever heard. */
  async watchAdvertisements({ signal }: { signal: AbortSignal }) {
    this.#watching++;
    signal.addEventListener("abort", () => this.#watching--);
  }
  /** Not in a browser. */
  get watching() {
    return this.#watching;
  }
}

export class FakeGanCube {
  readonly device: FakeBluetoothDevice;
  readonly log: string[] = [];
  /** How many times it was connected. */
  connection = 0;
  connectMs = 300;
  /** Ignores all requests, like a cube that was sent unreadable data. */
  mute = false;
  state: FakeCharacteristic | null = null;
  serial = 0;
  #cube;
  #encrypter: Encrypter;

  constructor(
    readonly generation: 2 | 4,
    puzzle: KPuzzle,
    { canListen = true } = {},
  ) {
    this.device = canListen ? new FakeListeningDevice(this) : new FakeBluetoothDevice(this);
    this.#cube = solvedState(puzzle);
    const { key, iv } = internals.GAN_ENCRYPTION_KEYS[0];
    const salt = FAKE_MAC.split(":").map((pair) => parseInt(pair, 16)).reverse();
    this.#encrypter = new internals.GanGen2CubeEncrypter(new Uint8Array(key), new Uint8Array(iv), new Uint8Array(salt));
  }

  get gatt() {
    return this.device.gatt;
  }
  get watching() {
    return this.device instanceof FakeListeningDevice ? this.device.watching : 0;
  }
  get facelets() {
    return toFacelets(this.#cube);
  }

  turn(move: QuarterTurn, { lose = false } = {}) {
    this.#cube = applyMove(this.#cube, move);
    this.serial++;
    if (lose) return;
    const prime = move.endsWith("'") ? 1 : 0;
    if (this.generation === 2) {
      const face = "URFDLB".indexOf(move[0]);
      this.#notify([[0, 4, 2], [4, 8, this.serial], [12, 4, face], [16, 1, prime], [47, 16, 100]]);
    } else {
      const face = [2, 32, 8, 1, 16, 4]["URFDLB".indexOf(move[0])];
      const serial: Field[] = [[48, 8, this.serial], [56, 8, this.serial >> 8]];
      this.#notify([[0, 8, 1], [8, 8, 7], [16, 8, 100], ...serial, [64, 2, prime], [66, 6, face]]);
    }
  }

  receive(encrypted: Uint8Array) {
    const message = this.#encrypter.decrypt(encrypted);
    const wantsFacelets = this.generation === 2 ? message[0] === 4 : message[0] === 0xdd && message[3] === 0xed;
    if (wantsFacelets && !this.mute) setTimeout(() => this.sendFacelets(), 20);
  }

  sendFacelets() {
    const { cp, co, ep, eo } = pieces(this.facelets);
    const head: Field[] =
      this.generation === 2
        ? [[0, 4, 4], [4, 8, this.serial]]
        : [[0, 8, 0xed], [8, 8, 16], [16, 8, this.serial], [24, 8, this.serial >> 8]];
    const at = this.generation === 2 ? { cp: 12, co: 33, ep: 47, eo: 91 } : { cp: 32, co: 53, ep: 69, eo: 113 };
    this.#notify([
      ...head,
      ...cp.slice(0, 7).map((v, i): Field => [at.cp + i * 3, 3, v]),
      ...co.slice(0, 7).map((v, i): Field => [at.co + i * 2, 2, v]),
      ...ep.slice(0, 11).map((v, i): Field => [at.ep + i * 4, 4, v]),
      ...eo.slice(0, 11).map((v, i): Field => [at.eo + i, 1, v]),
    ]);
  }

  #notify(fields: Field[]) {
    if (!this.gatt.connected || !this.state) return;
    const bytes = new Uint8Array(20);
    for (const [at, width, value] of fields) {
      for (let bit = 0; bit < width; bit++) {
        if ((value >> (width - 1 - bit)) & 1) bytes[(at + bit) >> 3] |= 128 >> ((at + bit) & 7);
      }
    }
    this.state.notify(new DataView(this.#encrypter.encrypt(bytes).buffer));
  }
}

/** First bit, number of bits, value. */
type Field = [number, number, number];

// Facelet numbers of each piece's place, in the order the cube reports pieces.
const CORNERS = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGES = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];

function pieces(facelets: string) {
  const find = (places: number[][]) =>
    places.map((place) => {
      for (let turned = 0; turned < place.length; turned++) {
        const seen = place.map((_, i) => facelets[place[(i + turned) % place.length]]).join("");
        const piece = places.findIndex((home) => home.map((at) => "URFDLB"[Math.floor(at / 9)]).join("") === seen);
        if (piece >= 0) return { piece, turned };
      }
      throw new Error("not a cube");
    });
  const corners = find(CORNERS);
  const edges = find(EDGES);
  return {
    cp: corners.map(({ piece }) => piece),
    co: corners.map(({ turned }) => turned),
    ep: edges.map(({ piece }) => piece),
    eo: edges.map(({ turned }) => turned),
  };
}
