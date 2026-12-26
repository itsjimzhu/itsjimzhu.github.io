/**
 * Works out the cube's state, and whether to trust it, from device events. This is
 * the only place that does so. Everything here is pure: the same start and events
 * always give the same result, which is what makes a replay exact.
 *
 *     let tracking = startTracking(cube);          // a new device object
 *     let tracking = startTracking(cube, capture); // a replay
 *     tracking = track(tracking, event);           // every event, in arrival order
 *
 * Use one tracking per device object, and keep it across reconnections. Keep any
 * tracking as a point in time, then `movesBetween(first, second)` gives exactly the
 * moves done between two of them, or says that it cannot be sure.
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
 * - Serials wrap at 256, so each has to be read as newer or older than the newest one.
 *   Up to 64 ahead is newer, and leaves a gap. Up to 32 back is older, or further back
 *   while moves from there are awaited. That is ample for the pinned GAN drivers: Gen2
 *   repeats at most 7 moves, and Gen3 and Gen4 disconnect when they hold back 17.
 * - Any other move means that many were lost, so it gives "lost". Any other snapshot is
 *   adopted, unless it agrees with the moves we kept or is probably from before a jump
 *   in serials.
 * - An older snapshot that agrees with the moves we kept is ignored. One that differs
 *   gives "lost", and a second in a row is adopted. If we kept no moves to compare it
 *   with, the second in a row gives "lost", and it takes 6 to adopt one, or 3 if it is
 *   more than 32 back. After one of those, only something newer than our state restores
 *   "synced". An older move that differs gives "lost" too.
 *
 * What can still go unnoticed: 223 or more moves lost in a row, with no event and no
 * disconnection. The next move can then pass for an old one, or after about 256 for a
 * new one, and "synced" is wrong. Current snapshots put it right as described above,
 * unless the cube is in the very state it was in 256 moves before.
 *
 * Without serials. Moves are applied as they arrive, and a snapshot is taken to be
 * current when it arrives. A lost, repeated or late event cannot be noticed until the
 * next snapshot disagrees, so "synced" is weaker and `missedMoves` stays null. Even
 * then the moves themselves are unproven, so `movesBetween` never gives a list.
 */
import { invertMove } from "../cube/moves";
import { applyMove, applyMoves, parseFacelets, statesEqual, type CubeState, type KPuzzle } from "../cube/state";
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
   * to, or may not, as after a reconnection. It never goes down. To get the moves
   * between two points use `movesBetween`, not this.
   */
  readonly discontinuities: number;
  /**
   * Whether the last device snapshot agreed with the tracked state. Null if they could
   * not be compared: the first one, one after missing moves or a reconnection, one with
   * moves still awaited, an older one that was ignored, or a bad one.
   */
  readonly snapshotMatched: boolean | null;
  /** Private to this file. */
  readonly memory: Memory;
}

/** Serials in here are unwrapped, so they keep rising past 255, except `before`. */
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
  /** The moves that led to `state`. Null exactly when `at` is. */
  readonly log: Log | null;
  /** After a jump in serials: the newest serial before it, from 0 to 255. */
  readonly before: number | null;
  /** Snapshots in a row that read as older, but that we cannot show to be. */
  readonly doubts: number;
  /** The newest serial of the events that `doubts` is about, and of moves like them. From 0 to 255. */
  readonly doubted: number | null;
  /** Whether one of them was too far from `newest` to join it. */
  readonly doubtedFar: boolean;
  /** Whether the last device snapshot is the one we adopted. */
  readonly lastAdopted: boolean;
}

type Held = ReadonlyMap<number, MoveEvent>;
type Run = { state: CubeState; at: number; held: Held; log: Log };

/**
 * Every move from `joined` up to the state it belongs to, one per serial. Only the
 * newest are kept: `recent` is filled, then becomes `older`, and the old `older` goes.
 * Nothing is copied, so the cost per move does not depend on the length.
 */
interface Log {
  /** Serials can be compared only if this is the same object. */
  readonly numbering: { readonly from: number };
  readonly joined: number;
  /** Whether it goes back to the first state since connecting, so nothing older can turn up. */
  readonly whole: boolean;
  readonly older: Link | null;
  readonly recent: Link | null;
}
interface Link {
  readonly event: MoveEvent;
  readonly previous: Link | null;
  /** Links up to and including this one. */
  readonly count: number;
}

const NOTHING_HELD: Held = new Map();
const NO_DOUBTS = { doubts: 0, doubted: null, doubtedFar: false };
const TRUSTED_AHEAD = 64;
const TRUSTED_BACK = 32;
/** At least this many moves are kept, and at most twice as many. */
const MOVES_KEPT = 1000;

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
    memory: {
      cube,
      live: false,
      at: null,
      newest: null,
      held: NOTHING_HELD,
      behind: null,
      log: null,
      before: null,
      ...NO_DOUBTS,
      lastAdopted: false,
    },
  };
  if (!start?.startState) return empty;
  const { facelets, source, deviceSerial } = start.startState;
  const parsed = parseFacelets(cube, facelets);
  if (!parsed.ok) return { ...empty, reason: "invalid-facelets" };
  const at = deviceSerial === null ? null : deviceSerial & 255;
  const memory = { ...empty.memory, live: true, at, newest: at, log: at === null ? null : newLog(at, true) };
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

/**
 * - "complete": these are exactly the moves done between the two points, each once and in
 *   the order they were done, and the cube itself sent the second state. Safe to save, if
 *   `second` came from tracking a snapshot requested after the last move.
 * - "unconfirmed": the same, but the second state is only our own reckoning. A move lost
 *   just before it would not show yet. Do not save: request a snapshot, `track` it, and
 *   ask again with that tracking as the second point.
 * - "incomplete": there is no list.
 *
 * `moves` are the original events, so their times and `seq` are untouched. `seq` and
 * `hostReceivedMs` need not rise, because a late move is put where it belongs.
 */
export type MovesBetween =
  | { readonly status: "complete" | "unconfirmed"; readonly moves: readonly MoveEvent[] }
  | { readonly status: "incomplete"; readonly reason: IncompleteReason };

export type IncompleteReason =
  /** One of the points is not "synced". */
  | "not-synced"
  /** The cube does not number its moves, so a lost or repeated one could go unseen. */
  | "no-serials"
  /** The second state includes moves not reported yet. A later point may be complete. */
  | "awaiting-moves"
  /** Moves were missed, the cube reconnected, or the points are not in order on one tracking. */
  | "interrupted"
  /** More moves ago than the tracker keeps, which is at least 1000. */
  | "too-long"
  /** The moves do not lead from the first state to the second, so something is wrong. */
  | "states-disagree";

/**
 * The moves done after `first`, up to and including `second`: two results of `track` from
 * the same tracking. Request a snapshot at both points, so that moves lost just before
 * either are not put on the wrong side of it.
 */
export function movesBetween(first: Tracking, second: Tracking): MovesBetween {
  const incomplete = (reason: IncompleteReason): MovesBetween => ({ status: "incomplete", reason });
  if (first.status !== "synced" || second.status !== "synced") return incomplete("not-synced");
  const { at: from, log: firstLog } = first.memory;
  const { at: to, log, behind } = second.memory;
  if (from === null || to === null || !firstLog || !log) return incomplete("no-serials");
  if (firstLog.numbering !== log.numbering || from > to) return incomplete("interrupted");
  if (from < log.joined) return incomplete(behind && from >= behind.log.joined ? "awaiting-moves" : "interrupted");
  const moves = lastMoves(log, to - from);
  if (!moves) return incomplete("too-long");
  const end = applyMoves(first.state!, moves.map(({ move }) => move));
  if (!statesEqual(end, second.state!)) return incomplete("states-disagree");
  const confirmed = second.source === "device" && second.memory.doubted === null;
  return { status: confirmed ? "complete" : "unconfirmed", moves };
}

function onConnection(t: Tracking, event: ConnectionEvent): Tracking {
  if (t.state) return cutOff(t, "disconnected");
  return cutOff(t, event.status === "connecting" ? t.reason : event.status);
}

function onMove(t: Tracking, event: MoveEvent): Tracking {
  const { live, at, newest, held, behind, log } = t.memory;
  const { move, deviceSerial } = event;
  if (deviceSerial === null || (live && at === null)) {
    if (!live) return t;
    // A cube that numbers its snapshots but not this move: there is no telling where it goes.
    if (at !== null) return cutOff(t, "missing-moves");
    return update(t, { state: applyMove(t.state!, move), source: "accumulated" }, {});
  }

  const serial = unwrap(deviceSerial, t.memory);
  if (serial === null) {
    const older = !live && isFarBack(t.memory, deviceSerial);
    return older ? doubt(t, deviceSerial, 0) : jump(t, event, deviceSerial);
  }
  const nowNewest = Math.max(newest ?? serial, serial);
  if (!live) return update(t, {}, { newest: nowNewest, held: hold(held, serial, event) });

  // A serial that comes back with another move has gone all the way round.
  const known = knownMove(t.memory, serial);
  if (known && known.move !== move) return jump(t, event, deviceSerial);
  if (serial <= at!) {
    if (behind) return catchUp(t, behind, serial, event);
    return known ? t : doubt(t, deviceSerial, 0);
  }

  const run = advance({ state: t.state!, at: at!, held: hold(held, serial, event), log: log! });
  return update(
    t,
    {
      state: run.state,
      source: run.at === at ? t.source : "accumulated",
      ...(run.held.size > 0 && { status: "lost", reason: "missing-moves" }),
      // The awaited moves were overtaken, so they are not coming.
      discontinuities: t.discontinuities + (behind ? 1 : 0),
    },
    { at: run.at, held: run.held, log: run.log, newest: nowNewest, behind: null, ...NO_DOUBTS },
  );
}

/** A move that the adopted snapshot already includes: use it to check that snapshot. */
function catchUp(t: Tracking, behind: Run, serial: number, event: MoveEvent): Tracking {
  if (serial <= behind.at) return t;
  const { lastAdopted } = t.memory;
  const run = advance({ ...behind, held: hold(behind.held, serial, event) });
  if (run.at !== t.memory.at) return update(t, {}, { behind: run });
  if (statesEqual(run.state, t.state!)) {
    return update(t, lastAdopted ? { snapshotMatched: true } : {}, { behind: null, log: run.log });
  }
  return update(
    t,
    {
      status: "lost",
      reason: "snapshot-mismatch",
      discontinuities: t.discontinuities + 1,
      ...(lastAdopted && { snapshotMatched: false }),
    },
    { behind: null },
  );
}

function onSnapshot(t: Tracking, { facelets, deviceSerial }: FaceletsEvent): Tracking {
  const { cube, live, at, held, behind, log } = t.memory;
  const parsed = parseFacelets(cube, facelets);
  const serial = deviceSerial === null ? null : unwrap(deviceSerial, t.memory);
  const readsAsOlder = live && at !== null && serial !== null && serial < at;
  if (!parsed.ok) {
    if (readsAsOlder) return ignoreSnapshot(t);
    const status = t.state ? "lost" : "unknown";
    return update(t, { status, reason: "invalid-facelets", snapshotMatched: null }, { lastAdopted: false });
  }
  const { state } = parsed;

  if (deviceSerial !== null && (live ? at !== null && (serial === null || serial < at) : serial === null)) {
    const past = live ? stateAt(t, at! - ((at! - deviceSerial) & 255)) : null;
    if (past && statesEqual(past, state)) return ignoreSnapshot(t);
    if (readsAsOlder || (!past && isFarBack(t.memory, deviceSerial))) {
      const doubting = doubt(t, deviceSerial, 1);
      const { doubts, doubted } = doubting.memory;
      // It takes more of them where a late one is likelier. One that differs from the moves
      // we kept is not merely late.
      const enough = past ? 2 : readsAsOlder ? 6 : 3;
      if (doubts < enough || doubted !== (deviceSerial & 255)) {
        const ignored = ignoreSnapshot(doubting);
        if (past) return update(ignored, { status: "lost", reason: "snapshot-mismatch", snapshotMatched: false }, {});
        if (!live || (doubts === 1 && readsAsOlder)) return ignored;
        return update(ignored, { status: "lost", reason: "missing-moves" }, {});
      }
    }
    // Too far from what we have for anything held to be joined to it.
    const fresh = deviceSerial & 255;
    const before = live ? t.memory.newest! & 255 : t.memory.before;
    return adopt(t, state, fresh, { log: newLog(fresh, false), before, broke: t.state !== null, matched: null });
  }

  if (!live) {
    const { before, doubted } = t.memory;
    const log = serial === null ? null : newLog(serial, before === null && doubted === null);
    return adopt(t, state, serial, { held, log, before, broke: t.state !== null, matched: null });
  }
  if (at === null || serial === null) {
    // No serials to compare, so take it to be of this moment.
    const matched = held.size > 0 ? null : statesEqual(t.state!, state);
    const fresh = deviceSerial === null ? null : deviceSerial & 255;
    const broke = !matched || behind !== null;
    return adopt(t, state, fresh, { log: fresh === null ? null : newLog(fresh, false), broke, matched });
  }
  if (serial === at) {
    const matched = statesEqual(t.state!, state);
    // This may be from before the far one we doubted, so only something newer settles it.
    if (matched && t.memory.doubtedFar) return ignoreSnapshot(t);
    const kept = matched ? { behind, log } : { behind: null, log: restart(log!, at) };
    return adopt(t, state, at, { held, ...kept, before: t.memory.before, broke: !matched, matched });
  }
  // Ahead of us because of missing moves, or because it overtook them.
  return adopt(t, state, serial, {
    held,
    behind: held.size > 0 ? null : (behind ?? { state: t.state!, at, held: NOTHING_HELD, log: log! }),
    log: restart(log!, serial),
    before: t.memory.before,
    broke: held.size > 0,
    matched: null,
  });
}

function ignoreSnapshot(t: Tracking): Tracking {
  const { lastAdopted, behind } = t.memory;
  // `lastAdopted` only matters while moves are awaited.
  if (t.snapshotMatched === null && !(lastAdopted && behind)) return t;
  return update(t, { snapshotMatched: null }, { lastAdopted: false });
}

/** Notes an event that reads as older, in case it turns out to be newer after all. */
function doubt(t: Tracking, deviceSerial: number, snapshots: 0 | 1): Tracking {
  const { doubts, doubted } = t.memory;
  const serial = deviceSerial & 255;
  const newer = doubted === null || ((serial - doubted) & 255) < 128;
  const doubtedFar = t.memory.doubtedFar || unwrap(serial, t.memory) === null;
  return update(t, {}, { doubts: doubts + snapshots, doubted: newer ? serial : doubted, doubtedFar });
}

function adopt(
  t: Tracking,
  state: CubeState,
  at: number | null,
  how: {
    held?: Held;
    behind?: Run | null;
    log: Log | null;
    before?: number | null;
    broke: boolean;
    matched: boolean | null;
  },
): Tracking {
  const later = new Map([...(how.held ?? NOTHING_HELD)].filter(([serial]) => at !== null && serial > at));
  const run = at === null ? { state, at, held: NOTHING_HELD, log: null } : advance({ state, at, held: later, log: how.log! });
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
      behind: how.behind ?? null,
      log: run.log,
      before: how.before ?? null,
      ...NO_DOUBTS,
      lastAdopted: true,
    },
  );
}

/** Nothing that arrives from now on can be joined to `state`. Keeps it for display. */
function cutOff(t: Tracking, reason: SyncReason | null): Tracking {
  return update(
    t,
    { status: t.state ? "lost" : "unknown", reason },
    { live: false, at: null, newest: null, held: NOTHING_HELD, behind: null, log: null, before: null, ...NO_DOUBTS },
  );
}

/** This move is too far from the others to join them, so many are missing. Start again from it. */
function jump(t: Tracking, event: MoveEvent, deviceSerial: number): Tracking {
  const { live, newest, before } = t.memory;
  const first = deviceSerial & 255;
  return update(
    cutOff(t, "missing-moves"),
    {},
    { newest: first, held: new Map([[first, event]]), before: live ? newest! & 255 : before },
  );
}

/**
 * Whether a serial too far from `newest` to join it is probably older. After a jump, that
 * is one from inside the jump, or a little before it. Otherwise it is the nearer way
 * round, but nothing that far back can be older than the first state since connecting.
 */
function isFarBack(memory: Memory, deviceSerial: number): boolean {
  if (memory.live && memory.log!.whole) return false;
  return ((memory.newest! - deviceSerial) & 255) <= (reachOfJump(memory) ?? 127);
}

/** How far back from `newest` a serial could be from before the last jump. Null if there was none lately. */
function reachOfJump({ live, newest, before, log }: Memory): number | null {
  if (before === null) return null;
  // Once this many moves have followed it, nothing from before it is still on its way.
  if (live && newest! - log!.numbering.from > TRUSTED_BACK) return null;
  // The next few serials are always newer.
  return Math.min(((newest! - before) & 255) + TRUSTED_BACK, 255 - TRUSTED_BACK);
}

/** The unwrapped serial, or null if it is too far from `newest` to be sure. */
function unwrap(serial: number, memory: Memory): number | null {
  const { newest, behind } = memory;
  if (newest === null) return serial & 255;
  const ahead = (serial - newest) & 255;
  // After a long jump, one from before it can look a little newer.
  if (ahead <= TRUSTED_AHEAD) return 256 - ahead <= (reachOfJump(memory) ?? 0) ? null : newest + ahead;
  const awaited = behind ? newest - behind.at - 1 : 0;
  return 256 - ahead <= Math.max(TRUSTED_BACK, awaited) ? newest + ahead - 256 : null;
}

function hold(held: Held, serial: number, event: MoveEvent): Held {
  return held.has(serial) ? held : new Map(held).set(serial, event);
}

function newLog(at: number, whole: boolean): Log {
  return { numbering: { from: at }, joined: at, whole, older: null, recent: null };
}

function restart({ numbering }: Log, at: number): Log {
  return { numbering, joined: at, whole: false, older: null, recent: null };
}

function append(log: Log, event: MoveEvent): Log {
  const { recent } = log;
  if (recent?.count === MOVES_KEPT) return { ...log, older: recent, recent: { event, previous: null, count: 1 } };
  return { ...log, recent: { event, previous: recent, count: (recent?.count ?? 0) + 1 } };
}

/** The last `count` moves, oldest first. Null if that many are not kept. */
function lastMoves({ older, recent }: Log, count: number): MoveEvent[] | null {
  if (count > (older?.count ?? 0) + (recent?.count ?? 0)) return null;
  const moves: MoveEvent[] = [];
  for (const newest of [recent, older]) {
    for (let link = newest; link && moves.length < count; link = link.previous) moves.push(link.event);
  }
  return moves.reverse();
}

/** The move we have for this serial, if any. */
function knownMove({ at, held, log, behind }: Memory, serial: number): MoveEvent | undefined {
  const early = held.get(serial) ?? behind?.held.get(serial);
  if (early) return early;
  if (serial > at!) return undefined;
  if (behind && serial <= behind.at) return lastMoves(behind.log, behind.at - serial + 1)?.[0];
  return lastMoves(log!, at! - serial + 1)?.[0];
}

/** Our state at an earlier serial, or null if we do not have the moves since. */
function stateAt(t: Tracking, serial: number): CubeState | null {
  const { at, log, behind } = t.memory;
  const from = behind && serial <= behind.at ? behind : { state: t.state!, at: at!, log: log! };
  const moves = lastMoves(from.log, from.at - serial);
  return moves && applyMoves(from.state, moves.reverse().map(({ move }) => invertMove(move)));
}

/** Applies held moves for as long as there is no gap. */
function advance({ state, at, held, log }: Run): Run {
  const rest = new Map(held);
  for (let event = rest.get(at + 1); event; event = rest.get(at + 1)) {
    state = applyMove(state, event.move);
    log = append(log, event);
    at += 1;
    rest.delete(at);
  }
  return { state, at, held: rest, log };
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
