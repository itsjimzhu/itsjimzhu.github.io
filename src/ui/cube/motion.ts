/**
 * How the drawn cube is turned as a whole: standing in the hold, dragged, or following a gyro.
 * No screen and no clock in here. Times are milliseconds on one clock, given by the caller.
 *
 * This is a guess and only for showing. The gyro cannot tell which colour is in front, only
 * how far the cube has turned since `reset`, and it can drift. Nothing here corrects that by
 * itself, and nothing may be read from it about the cube's state or its hold.
 */
import { frameOf, HOLDS, rotationAlg, type Axis, type Hold } from "../../algs/hold";
import { FACES, type Face } from "../../cube/moves";
import { OUTWARD, type Vector } from "./geometry";

export interface Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * The picture is this far behind. Samples of the owner's cube are 90 ms apart, and 99 % of the
 * gaps are shorter than this, so the next one is nearly always there to move towards. The
 * turns of the sides wait as long, or a slice would show as two turns and then a jump.
 */
export const BEHIND_MS = 125;
/** Below this many degrees a new sample is not worth drawing: it is noise of a cube that lies still. */
const SMALLEST_DEGREES = 0.15;
/** Dragging over the width of a phone turns the cube around about once. */
const DEGREES_PER_PIXEL = 0.8;
/** Far enough to look at the top or the bottom, not so far that the cube turns over. */
const STEEPEST = 65;

const NONE: Quaternion = { x: 0, y: 0, z: 0, w: 1 };

function multiply(a: Quaternion, b: Quaternion): Quaternion {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}
const inverse = ({ x, y, z, w }: Quaternion): Quaternion => ({ x: -x, y: -y, z: -z, w });
const dot = (a: Quaternion, b: Quaternion) => a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;

function unit(q: Quaternion): Quaternion | null {
  const length = Math.hypot(q.x, q.y, q.z, q.w);
  return length > 0.5 && length < 2 ? { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length } : null;
}

function between(a: Quaternion, b: Quaternion, part: number): Quaternion {
  const cosine = dot(a, b);
  const angle = Math.acos(Math.min(1, Math.abs(cosine)));
  // Nearly the same: the usual formula would divide by almost 0.
  const near = angle < 0.001;
  const p = near ? 1 - part : Math.sin((1 - part) * angle) / Math.sin(angle);
  const q = (near ? part : Math.sin(part * angle) / Math.sin(angle)) * (cosine < 0 ? -1 : 1);
  return unit({ x: p * a.x + q * b.x, y: p * a.y + q * b.y, z: p * a.z + q * b.z, w: p * a.w + q * b.w })!;
}

const degreesBetween = (a: Quaternion, b: Quaternion) => (2 * Math.acos(Math.min(1, Math.abs(dot(a, b)))) * 180) / Math.PI;

/** How to turn the cube from its place in the hold, about the axes of CSS. */
export interface Turned {
  axis: Vector;
  degrees: number;
}
function turnedBy(axis: Vector, w: number): Turned {
  const size = Math.hypot(...axis);
  if (size < 1e-9) return { axis: [0, 1, 0], degrees: 0 };
  return { axis: [axis[0] / size, axis[1] / size, axis[2] / size], degrees: (2 * Math.atan2(size, w) * 180) / Math.PI };
}
export interface Dragged {
  sideways: number;
  down: number;
}

interface Sample {
  at: number;
  /** The cube was still like this at this time. */
  until: number;
  q: Quaternion;
}

export class CubeMotion {
  #samples: Sample[] = [];
  /** The sample that is shown exactly in the hold. */
  #zero: Quaternion | null = null;
  #following = true;
  #hold: Hold | null = null;
  #dragged: Dragged = { sideways: 0, down: 0 };
  #listeners = new Set<() => void>();

  /** Tells whoever draws that there is something new to draw. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Whether the gyro turns the picture now. Otherwise it can be dragged. */
  get follows(): boolean {
    return this.#following && this.#samples.length > 0;
  }

  setFollowing(following: boolean): void {
    this.#following = following;
    this.#dragged = { sideways: 0, down: 0 };
    this.tell();
  }

  /** Another hold is shown at once, so what the gyro says now counts as that one. */
  setHold(hold: Hold | null): void {
    if (hold?.top === this.#hold?.top && hold?.front === this.#hold?.front) return;
    this.#hold = hold;
    this.reset();
  }

  /** The first one counts as the hold, until `reset`. */
  sample(quaternion: Quaternion, at: number): void {
    const q = unit(quaternion);
    if (!q) return;
    const last = this.#samples.at(-1);
    if (!last || !this.#zero) this.#zero = q;
    // It may have been dragged before the gyro started. Seen from there it would not match the hands.
    if (this.#following) this.#dragged = { sideways: 0, down: 0 };
    // Samples can arrive in one go, after the page was hidden. Then only the last one counts.
    if (last && at <= last.until) this.#samples.pop();
    if (last && at > last.until && degreesBetween(last.q, q) < SMALLEST_DEGREES) {
      last.until = at;
      return;
    }
    const time = Math.max(at, last?.until ?? at);
    this.#samples.push({ at: time, until: time, q });
    if (this.#samples.length > 50) this.#samples.shift();
    this.tell();
  }

  /** There is no gyro any more. The cube stands in its hold again, and the next sample counts as that. */
  lost(): void {
    if (this.#samples.length === 0) return;
    this.#samples = [];
    this.#zero = null;
    this.tell();
  }

  /** From now on the cube is shown exactly in the hold, however it is turned. */
  reset(): void {
    const last = this.#samples.at(-1);
    this.#zero = last?.q ?? null;
    if (last) this.#samples = [last];
    this.#dragged = { sideways: 0, down: 0 };
    this.tell();
  }

  /** By this many pixels. Does nothing while it follows the gyro. */
  drag(right: number, down: number): void {
    if (this.follows) return;
    const { sideways, down: before } = this.#dragged;
    this.#dragged = {
      sideways: sideways + right * DEGREES_PER_PIXEL,
      down: Math.max(-STEEPEST, Math.min(STEEPEST, before - down * DEGREES_PER_PIXEL)),
    };
    this.tell();
  }

  /** As it was left by an earlier drag. */
  place(dragged: Dragged): void {
    this.#dragged = dragged;
    this.tell();
  }

  get dragged(): Dragged {
    return this.#dragged;
  }

  /** What to draw at this time. The picture is `BEHIND_MS` late. */
  turned(now: number): Turned {
    if (!this.follows || !this.#zero || !this.#hold) return { axis: [0, 1, 0], degrees: 0 };
    const q = multiply(inverse(this.#zero), this.#sampleAt(now - BEHIND_MS));
    // The gyro's axes point to the red, blue and white sides: see `GyroEvent`. So the axis of the
    // turn is known by colour, and the hold says where those colours are. The axes of CSS are a
    // mirror image of the gyro's, which reverses the turn.
    const frame = frameOf(this.#hold);
    const place = (colour: Face) => OUTWARD[FACES.find((each) => frame[each] === colour)!];
    const [red, blue, white] = [place("R"), place("B"), place("U")];
    const axis = [0, 1, 2].map((i) => -(q.x * red[i] + q.y * blue[i] + q.z * white[i])) as [number, number, number];
    return turnedBy(axis, q.w);
  }

  /** Whether the picture still changes after this time, if nothing new arrives. */
  moving(now: number): boolean {
    return this.follows && this.#samples.length > 1 && now - BEHIND_MS < this.#samples.at(-1)!.at;
  }

  #sampleAt(time: number): Quaternion {
    while (this.#samples.length > 1 && this.#samples[1].at <= time) this.#samples.shift();
    const [last, next] = this.#samples;
    if (!last) return NONE;
    if (!next || time <= last.at) return last.q;
    // After a longer gap it waits, and then moves in the time that is left. So it never jumps.
    const from = Math.max(last.until, next.at - BEHIND_MS);
    return time <= from ? last.q : between(last.q, next.q, (time - from) / (next.at - from));
  }

  protected tell(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}

/** How long the cube takes to stand straight once it is let go. */
const SETTLE_MS = 150;
const AXES: Record<Axis, Vector> = { x: OUTWARD.R, y: OUTWARD.U, z: OUTWARD.F };

function about([x, y, z]: Vector, degrees: number): Quaternion {
  const [s, c] = [Math.sin((degrees * Math.PI) / 360), Math.cos((degrees * Math.PI) / 360)];
  return { x: x * s, y: y * s, z: z * s, w: c };
}

/** How each hold is turned from U on top and F in front, about the axes of CSS. */
const PLACES = HOLDS.map((hold) => ({
  hold,
  q: rotationAlg(hold).split(" ").filter(Boolean).reduce((q, axis) => multiply(about(AXES[axis as Axis], 90), q), NONE),
}));
const placeOf = ({ top, front }: Hold) => PLACES.find(({ hold }) => hold.top === top && hold.front === front)!.q;

/**
 * For choosing a hold: a drag turns the cube itself, any way round, and tells the nearest hold.
 * Let go, or given another hold, it turns until it stands in that one.
 */
export class ChoosingMotion extends CubeMotion {
  /** How the cube is turned now, and in the hold that is shown. As in `PLACES`. */
  #now: Quaternion;
  #target: Quaternion;
  #settling: { from: Quaternion; since: number | null } | null = null;
  #dragging = false;
  #onHold: (hold: Hold) => void;

  constructor(hold: Hold, onHold: (hold: Hold) => void) {
    super();
    this.#now = this.#target = placeOf(hold);
    this.#onHold = onHold;
  }

  override setHold(hold: Hold | null): void {
    if (hold) this.#target = placeOf(hold);
    if (!this.#dragging) this.drop();
  }

  override drag(right: number, down: number): void {
    this.#dragging = true;
    this.#settling = null;
    const turn = multiply(about([1, 0, 0], -down * DEGREES_PER_PIXEL), about([0, 1, 0], right * DEGREES_PER_PIXEL));
    this.#now = multiply(turn, this.#now);
    this.tell();
    const near = ({ q }: { q: Quaternion }) => Math.abs(dot(q, this.#now));
    this.#onHold(PLACES.reduce((best, each) => (near(each) > near(best) ? each : best)).hold);
  }

  drop = (): void => {
    this.#dragging = false;
    this.#settling = { from: this.#now, since: null };
    this.tell();
  };

  override turned(now: number): Turned {
    if (this.#settling) {
      const { from, since } = this.#settling;
      const part = Math.min(1, (now - (since ?? now)) / SETTLE_MS);
      this.#now = between(from, this.#target, part);
      this.#settling = part < 1 ? { from, since: since ?? now } : null;
    }
    const { x, y, z, w } = multiply(this.#now, inverse(this.#target));
    return turnedBy([x, y, z], w);
  }

  override moving(): boolean {
    return this.#settling !== null;
  }
}
