/**
 * Works out the cube's state, and whether to trust it, from device events. This is
 * the only place that does so. Everything here is pure: the same start and events
 * always give the same result, which is what makes a replay exact.
 *
 *     let tracking = startTracking(cube);          // a new device object
 *     let tracking = startTracking(cube, capture); // a replay
 *     tracking = track(tracking, event);           // every event, in arrival order
 *
 * Use one tracking per device object, and keep it across reconnections.
 *
 * With serials. "Synced" means the state is right as of `serial`, and no event
 * showed a later serial. A move lost since then shows up only at the next event.
 * - Each move is applied once, in serial order. One the state already includes is
 *   skipped, and one that arrives early is held until the gap before it is filled.
 * - A gap gives "lost". Filling it brings the state up to date, but only a current
 *   device snapshot restores "synced".
 * - A snapshot older than the state is ignored. If it is newer than the state but
 *   older than a held move, the held moves are applied on top of it.
 * - A snapshot newer than the state is adopted. The moves it already includes are
 *   then awaited, and `missedMoves` counts them. If they arrive and lead to the same
 *   state, continuity never broke. If a later move comes first, it did. If they lead
 *   to another state, one of the two is wrong, so the status is "lost".
 * - Serials are compared modulo 256, and trusted up to 64 either side of the newest
 *   one. A move further away gives "lost". 192 or more moves lost in a row, with no
 *   event in between, can look like old ones and go unnoticed.
 *
 * Without serials. Moves are applied as they arrive, and a snapshot is taken to be
 * current when it arrives. A lost, repeated or late event cannot be noticed until the
 * next snapshot disagrees, so "synced" is weaker and `missedMoves` stays null.
 */
import type { QuarterTurn } from "../cube/moves";
import { applyMove, parseFacelets, statesEqual, type CubeState, type KPuzzle } from "../cube/state";
import type {
  ConnectionEvent,
  DeviceEvent,
  DeviceInfo,
  FaceletsEvent,
  MoveEvent,
  SyncReason,
  SyncStatus,
} from "./types";

/** Where a replay starts. A `CaptureFile` fits this. */
export interface TrackingStart {
  /** Null if the state was not in sync, so tracking starts as "unknown". */
  startState: {
    facelets: string;
    source: "device" | "accumulated";
    deviceSerial: number | null;
  } | null;
  /** Null if no cube was connected. */
  device: DeviceInfo | null;
}

export interface Tracking {
  /** The last known state. Only trust it when `status` is "synced". Null if there never was one. */
  readonly state: CubeState | null;
  /** "device" if `state` is exactly what the cube sent, "accumulated" if moves were applied since. */
  readonly source: "device" | "accumulated" | null;
  /** The serial `state` includes, from 0 to 255. Null if the cube gives none. */
  readonly serial: number | null;
  /** "unknown" until the first device snapshot. */
  readonly status: SyncStatus;
  /** Why `status` is what it is. Null if nothing has happened yet. */
  readonly reason: SyncReason | null;
  /**
   * Moves the cube made that have not been reported. It can be above 0 while
   * "synced", when a snapshot arrived before a move it includes. Null if unknown.
   */
  readonly missedMoves: number | null;
  /**
   * How many times `state` was replaced by one that the reported moves do not lead
   * to, or may not, as after a reconnection. It never goes down.
   *
   * The moves reported between two points are complete if both are "synced",
   * `discontinuities` is the same at both, and `missedMoves` is 0 at the second.
   */
  readonly discontinuities: number;
  /**
   * Whether the last device snapshot agreed with the tracked state. Null if they
   * could not be compared: the first, a newer one with moves awaited, or a bad one.
   */
  readonly snapshotMatched: boolean | null;
  /** Private to this file. */
  readonly memory: Memory;
}

/** Serials in here are unwrapped: they keep rising past 255. */
interface Memory {
  readonly cube: KPuzzle;
  /** False until a snapshot arrives, and again when moves can no longer be joined to `state`. */
  readonly live: boolean;
  /** The serial of `state`. Null without serials. */
  readonly at: number | null;
  readonly newest: number | null;
  /** Moves after a gap. */
  readonly held: Held;
  /** The state before a snapshot that overtook its moves, being brought up to `at`. */
  readonly behind: Run | null;
}

type Held = ReadonlyMap<number, QuarterTurn>;
type Run = { state: CubeState; at: number; held: Held };

const NOTHING_HELD: Held = new Map();
const TRUSTED_DISTANCE = 64;

/** Never throws: a start state that is not a real cube gives "unknown". */
export function startTracking(cube: KPuzzle, start?: TrackingStart): Tracking {
  const empty: Tracking = {
    state: null,
    source: null,
    serial: null,
    status: "unknown",
    reason: start?.device ? "connected" : null,
    missedMoves: null,
    discontinuities: 0,
    snapshotMatched: null,
    memory: { cube, live: false, at: null, newest: null, held: NOTHING_HELD, behind: null },
  };
  if (!start?.startState) return empty;
  const { facelets, source, deviceSerial } = start.startState;
  const parsed = parseFacelets(cube, facelets);
  if (!parsed.ok) return { ...empty, reason: "invalid-facelets" };
  const at = deviceSerial === null ? null : deviceSerial & 255;
  const memory = { ...empty.memory, live: true, at, newest: at };
  return update(empty, { state: parsed.state, source, status: "synced", reason: "snapshot" }, memory);
}

/** Returns the same object if the event changes nothing. */
export function track(tracking: Tracking, event: DeviceEvent): Tracking {
  switch (event.type) {
    case "connection":
      return onConnection(tracking, event);
    case "move":
      return onMove(tracking, event);
    case "facelets":
      // Other sources are software's own reckoning, so they prove nothing.
      return event.source === "device" ? onSnapshot(tracking, event) : tracking;
    default:
      return tracking;
  }
}

function onConnection(t: Tracking, event: ConnectionEvent): Tracking {
  if (t.state) return cutOff(t, "disconnected");
  return cutOff(t, event.status === "connecting" ? t.reason : event.status);
}

function onMove(t: Tracking, { move, deviceSerial }: MoveEvent): Tracking {
  const { live, at, newest, held, behind } = t.memory;
  if (deviceSerial === null || (live && at === null)) {
    if (!live) return t;
    // A cube that numbers its snapshots but not this move: there is no telling where it goes.
    if (at !== null) return cutOff(t, "missing-moves");
    return update(t, { state: applyMove(t.state!, move), source: "accumulated" }, {});
  }

  const serial = unwrap(deviceSerial, newest);
  if (serial === null) {
    const first = deviceSerial & 255;
    return update(cutOff(t, "missing-moves"), {}, { newest: first, held: new Map([[first, move]]) });
  }
  const nowNewest = Math.max(newest ?? serial, serial);
  if (!live) return update(t, {}, { newest: nowNewest, held: hold(held, serial, move) });

  if (serial <= at!) return behind ? catchUp(t, behind, serial, move) : t;

  const run = advance({ state: t.state!, at: at!, held: hold(held, serial, move) });
  return update(
    t,
    {
      state: run.state,
      source: run.at === at ? t.source : "accumulated",
      ...(run.held.size > 0 && { status: "lost", reason: "missing-moves" }),
      // The awaited moves were overtaken, so they are not coming.
      discontinuities: t.discontinuities + (behind ? 1 : 0),
    },
    { at: run.at, held: run.held, newest: nowNewest, behind: null },
  );
}

/** A move that the adopted snapshot already includes: use it to check that snapshot. */
function catchUp(t: Tracking, behind: Run, serial: number, move: QuarterTurn): Tracking {
  if (serial <= behind.at) return t;
  const run = advance({ ...behind, held: hold(behind.held, serial, move) });
  if (run.at !== t.memory.at) return update(t, {}, { behind: run });
  if (statesEqual(run.state, t.state!)) return update(t, { snapshotMatched: true }, { behind: null });
  return update(
    t,
    {
      status: "lost",
      reason: "snapshot-mismatch",
      discontinuities: t.discontinuities + 1,
      snapshotMatched: false,
    },
    { behind: null },
  );
}

function onSnapshot(t: Tracking, { facelets, deviceSerial }: FaceletsEvent): Tracking {
  const { cube, live, at, newest, held, behind } = t.memory;
  const serial = deviceSerial === null ? null : unwrap(deviceSerial, newest);
  if (live && at !== null && serial !== null && serial < at) return t;

  const parsed = parseFacelets(cube, facelets);
  if (!parsed.ok) {
    const status = t.state ? "lost" : "unknown";
    return update(t, { status, reason: "invalid-facelets", snapshotMatched: null }, {});
  }
  const { state } = parsed;
  const matched = t.state && statesEqual(t.state, state);

  if (!live) {
    // Far from the moves seen since the cut: either could be the old one, so wait for another.
    if (deviceSerial !== null && serial === null) {
      return update(t, { snapshotMatched: null }, { newest: deviceSerial & 255, held: NOTHING_HELD });
    }
    return adopt(t, state, serial, { held, behind: null, broke: t.state !== null, matched });
  }
  if (at === null || serial === null) {
    // No serial to compare, or so far ahead that nothing held can be joined to it.
    const unfinished = held.size > 0 || behind !== null || (at !== null && deviceSerial !== null);
    const fresh = deviceSerial === null ? null : deviceSerial & 255;
    return adopt(t, state, fresh, { held: NOTHING_HELD, behind: null, broke: !matched || unfinished, matched });
  }
  if (serial === at) {
    return adopt(t, state, at, { held, behind: matched ? behind : null, broke: !matched, matched });
  }
  if (held.size > 0) return adopt(t, state, serial, { held, behind: null, broke: true, matched });
  return adopt(t, state, serial, {
    held,
    behind: behind ?? { state: t.state!, at, held: NOTHING_HELD },
    broke: false,
    matched: null,
  });
}

function adopt(
  t: Tracking,
  state: CubeState,
  at: number | null,
  how: { held: Held; behind: Run | null; broke: boolean; matched: boolean | null },
): Tracking {
  const later = new Map([...how.held].filter(([serial]) => at !== null && serial > at));
  const run = at === null ? { state, at, held: NOTHING_HELD } : advance({ state, at, held: later });
  const gap = run.held.size > 0;
  return update(
    t,
    {
      state: run.state,
      source: run.at === at ? "device" : "accumulated",
      status: gap ? "lost" : "synced",
      reason: gap ? "missing-moves" : how.matched === false ? "snapshot-mismatch" : "snapshot",
      discontinuities: t.discontinuities + (how.broke ? 1 : 0),
      snapshotMatched: how.matched,
    },
    {
      live: true,
      at: run.at,
      newest: run.at === null ? null : Math.max(run.at, ...run.held.keys()),
      held: run.held,
      behind: how.behind,
    },
  );
}

/** Nothing that arrives from now on can be joined to `state`. Keeps it for display. */
function cutOff(t: Tracking, reason: SyncReason | null): Tracking {
  return update(
    t,
    { status: t.state ? "lost" : "unknown", reason },
    { live: false, at: null, newest: null, held: NOTHING_HELD, behind: null },
  );
}

/** The unwrapped serial nearest to `newest`, or null if it is too far away to be sure. */
function unwrap(serial: number, newest: number | null): number | null {
  if (newest === null) return serial & 255;
  const distance = ((serial - newest + 128) & 255) - 128;
  return Math.abs(distance) <= TRUSTED_DISTANCE ? newest + distance : null;
}

function hold(held: Held, serial: number, move: QuarterTurn): Held {
  return held.has(serial) ? held : new Map(held).set(serial, move);
}

/** Applies held moves for as long as there is no gap. */
function advance({ state, at, held }: Run): Run {
  const rest = new Map(held);
  for (let move = rest.get(at + 1); move; move = rest.get(at + 1)) {
    state = applyMove(state, move);
    at += 1;
    rest.delete(at);
  }
  return { state, at, held: rest };
}

function update(
  t: Tracking,
  changes: Partial<Omit<Tracking, "memory" | "serial" | "missedMoves">>,
  memoryChanges: Partial<Memory>,
): Tracking {
  const memory = { ...t.memory, ...memoryChanges };
  // After a cut there is no serial to report, but `state` still has its old one.
  const serial = memory.live ? (memory.at === null ? null : memory.at & 255) : t.serial;
  return { ...t, ...changes, serial, missedMoves: countMissed(memory), memory };
}

function countMissed({ live, at, newest, held, behind }: Memory): number | null {
  if (!live || at === null || newest === null) return null;
  if (behind) return at - behind.at - behind.held.size;
  return newest - at - held.size;
}
