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
  3: {
    service: "8653000a-43e6-47b7-9cb0-5fc21d4ae340",
    command: "8653000c-43e6-47b7-9cb0-5fc21d4ae340",
    state: "8653000b-43e6-47b7-9cb0-5fc21d4ae340",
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
  /** Whether a Gen3 or Gen4 cube sends lost turns again when the driver asks for them. */
  sendsHistory = false;
  /** Requests for the state that arrived. */
  asked = 0;
  state: FakeCharacteristic | null = null;
  serial = 0;
  /** The time that a Gen3 or Gen4 cube gives each turn. It stands still unless this is replaced. */
  now = () => 100;
  /** Every turn. The first one has serial 1. */
  readonly done: QuarterTurn[] = [];
  #cube;
  #encrypter: Encrypter;

  constructor(
    readonly generation: 2 | 3 | 4,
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
    this.done.push(move);
    if (lose) return;
    const prime = move.endsWith("'") ? 1 : 0;
    if (this.generation === 2) {
      // The last seven turns, newest first, so that the driver can fill in lost ones.
      const recent = this.done.slice(-7).reverse();
      this.#notify([
        [0, 4, 2],
        [4, 8, this.serial],
        ...recent.flatMap((each, i): Field[] => [
          [12 + 5 * i, 4, "URFDLB".indexOf(each[0])],
          [16 + 5 * i, 1, each.endsWith("'") ? 1 : 0],
          [47 + 16 * i, 16, 100],
        ]),
      ]);
      return;
    }
    const face = [2, 32, 8, 1, 16, 4]["URFDLB".indexOf(move[0])];
    // Gen3 packets are the same, one byte later.
    const at = this.generation === 3 ? 8 : 0;
    const head: Field[] = this.generation === 3 ? [[0, 8, 0x55], [8, 8, 1], [16, 8, 7]] : [[0, 8, 1], [8, 8, 7]];
    const serial: Field[] = [[at + 48, 8, this.serial], [at + 56, 8, this.serial >> 8]];
    const time = Math.round(this.now());
    const times = [0, 8, 16, 24].map((shift): Field => [at + 16 + shift, 8, (time >> shift) & 255]);
    this.#notify([...head, ...times, ...serial, [at + 64, 2, prime], [at + 66, 6, face]]);
  }

  receive(encrypted: Uint8Array) {
    const message = this.#encrypter.decrypt(encrypted);
    const wantsFacelets = {
      2: message[0] === 4,
      3: message[0] === 0x68 && message[1] === 1,
      4: message[0] === 0xdd && message[3] === 0xed,
    }[this.generation];
    if (wantsFacelets) this.asked++;
    if (this.mute) return;
    if (wantsFacelets) setTimeout(() => this.sendFacelets(), 20);
    const wantsHistory = this.generation === 3 ? message[0] === 0x68 && message[1] === 3 : this.generation === 4 && message[0] === 0xd1;
    if (wantsHistory && this.sendsHistory) setTimeout(() => this.#sendHistory(message[2], message[4]), 20);
  }

  /** Half a byte for each turn, going back from `serial`. That is one byte, and can be the turn after the last. */
  #sendHistory(serial: number, count: number) {
    const last = this.serial + ((serial - this.serial + 128) & 255) - 128;
    const at = this.generation === 3 ? 32 : 24;
    const type: Field[] = this.generation === 3 ? [[0, 8, 0x55], [8, 8, 6]] : [[0, 8, 0xd1]];
    this.#notify([
      ...type,
      [at - 16, 8, count / 2 + 1],
      [at - 8, 8, serial],
      ...Array.from({ length: count }, (_, i): Field => {
        const move = this.done[last - i - 1];
        // 7 is no face, so the driver leaves it out.
        if (!move) return [at + 4 * i, 4, 15];
        return [at + 4 * i, 4, [1, 5, 3, 0, 4, 2]["URFDLB".indexOf(move[0])] * 2 + (move.endsWith("'") ? 1 : 0)];
      }),
    ]);
  }

  sendFacelets() {
    const { cp, co, ep, eo } = pieces(this.facelets);
    const serial: [number, number] = [this.serial, this.serial >> 8];
    const head: Field[] = {
      2: [[0, 4, 4], [4, 8, this.serial]] as Field[],
      3: [[0, 8, 0x55], [8, 8, 2], [16, 8, 16], [24, 8, serial[0]], [32, 8, serial[1]]] as Field[],
      4: [[0, 8, 0xed], [8, 8, 16], [16, 8, serial[0]], [24, 8, serial[1]]] as Field[],
    }[this.generation];
    const at = {
      2: { cp: 12, co: 33, ep: 47, eo: 91 },
      3: { cp: 40, co: 61, ep: 77, eo: 121 },
      4: { cp: 32, co: 53, ep: 69, eo: 113 },
    }[this.generation];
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
