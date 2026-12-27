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
 * tracking as a point in time, then `movesBetween(first, second)` gives the moves done
 * between two of them, or says that it cannot be sure.
 *
 * With serials. "Synced" means the state is right as of `serial`, and no event
 * showed a later serial. A move lost since then shows up only at the next event.
 * - Each move is applied once, in serial order. One the state already includes is
 *   skipped, and one that arrives early is held until the gap before it is filled.
 * - A gap gives "lost". Filling it brings the state up to date, but only a current
 *   device snapshot restores "synced".
 * - A snapshot newer than the state is adopted. The moves it already includes are
 *   then awaited, and `missedMoves` counts them. If they arrive and lead to the same
 *   state, continuity never broke. If a later move comes first, it did. If they lead
 *   to another state, one of the two is wrong, so the status is "lost".
 * - Serials wrap at 256, so each has to be read as newer or older than the newest one.
 *   Up to 64 ahead is newer, and leaves a gap. Up to 32 back is older, or up to 63 back
 *   while moves from there are awaited. That is ample for the pinned GAN drivers: Gen2
 *   repeats at most 7 moves, and Gen3 and Gen4 disconnect when they hold back 17.
 * - Anything else means that many moves were lost. A move then gives "lost", and a
 *   snapshot is adopted, whatever states the cube was in before.
 * - A snapshot older than the state is not adopted. If it agrees with the moves we kept
 *   nothing is wrong, but the state no longer counts as confirmed. If it differs, or we
 *   kept no moves to compare it with, it gives "lost".
 * - A still cube keeps sending the same serial. So the fourth snapshot in a row with one
 *   serial is adopted even if that reads as older: the serials went round unnoticed.
 *
 * Snapshots with serial 0. GAN cubes have a fault: a snapshot sent while the counter is at
 * 255 says 0. So one that says 0 can include move 0, or end at move 255. Its stickers
 * decide, and they cannot fit both, because every quarter turn changes the permutation's parity.
 * - If it is our state after move 255, it counts as 255 and confirms that like any other.
 * - If we cannot tell yet, as with the first one after connecting or one that overtook its
 *   moves, both readings are followed, each as its own tracking: see `others`. The result
 *   shows the one with the fewest breaks, then one in sync, then one that could use the move.
 *   The first reading that later moves or snapshots prove right replaces the rest.
 * - So a break is reported only if no reading avoids it. Until one is proven, "synced" can be
 *   one move off: after a first snapshot that says 0, move 0 is taken to be a new one.
 *
 * What can still go unnoticed, if the connection stays up and no event comes meanwhile:
 * - After 224 to 255 lost moves, the next event can pass for an old one. "Synced" can then
 *   be wrong until a later event disagrees, or until the fourth snapshot of a still cube.
 * - After 256 or more, the next event can pass for a new one. "Synced" can be wrong until
 *   a snapshot disagrees. If the state happens to be the very one we expect, none will,
 *   and even a "complete" list then lacks a multiple of 256 moves.
 * - A snapshot that arrives very late, from before 65 or more lost moves, is adopted as if
 *   it were current. The pinned drivers should not deliver one.
 * Call `afterPause` whenever events may have been dropped for long: it rules out the first
 * two for that pause.
 *
 * Without serials. Moves are applied as they arrive, and a snapshot is taken to be
 * current when it arrives. A lost, repeated or late event cannot be noticed until the
 * next snapshot disagrees, so "synced" is weaker and `missedMoves` stays null. Even
 * then the moves themselves are unproven, so `movesBetween` never gives a list.
 */
import { invertMove, isQuarterTurn, OUTER_MOVES } from "../cube/moves";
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

/** Serials in here are unwrapped, so they keep rising past 255. */
interface Memory {
  readonly cube: KPuzzle;
  /** False until a snapshot arrives, and again when moves can no longer be joined to `state`. */
  readonly live: boolean;
  /** The serial of `state`. Null without serials. */
  readonly at: number | null;
  readonly newest: number | null;
  /** Moves after a gap, except those too old for the gap to be filled any more. */
  readonly held: Held;
  /** How many of those were dropped from `held`. */
  readonly dropped: number;
  /** The state before a snapshot that overtook its moves, being brought up to `at`. */
  readonly behind: Run | null;
  /** The moves that led to `state`. Null exactly when `at` is. */
  readonly log: Log | null;
  /** Whether the cube itself sent `state`, and nothing since then puts that in doubt. */
  readonly confirmed: boolean;
  /** The last snapshot if it read as older than `newest`, and how many in a row had its serial. */
  readonly older: { readonly serial: number; readonly count: number } | null;
  /** The other ways to read a snapshot that says 0, until it is clear which is right. They have none themselves. */
  readonly others: readonly Tracking[];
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
const TRUSTED_AHEAD = 64;
const TRUSTED_BACK = 32;
/** This many snapshots in a row with one serial are believed, even if it reads as older. */
const BELIEVED = 4;
/** At least this many moves are kept, and at most twice as many. */
const MOVES_KEPT = 1000;
/** Only a limit on the work. More than two readings need a second doubtful snapshot before the first is settled. */
const MOST_READINGS = 4;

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
      dropped: 0,
      behind: null,
      log: null,
      confirmed: false,
      older: null,
      others: [],
    },
  };
  if (!start?.startState) return empty;
  const { facelets, source, deviceSerial } = start.startState;
  const parsed = parseFacelets(cube, facelets);
  if (!parsed.ok) return { ...empty, reason: "invalid-facelets" };
  const at = deviceSerial === null ? null : deviceSerial & 255;
  const startAt = (at: number | null, others: readonly Tracking[]) => {
    const memory = { ...empty.memory, live: true, at, newest: at, log: at === null ? null : newLog(at), others };
    return update(empty, { state: parsed.state, source, status: "synced", reason: "snapshot" }, memory);
  };
  // What the cube itself sent as 0 can be 255, here too.
  return startAt(at, at === 0 && source === "device" ? [startAt(-1, [])] : []);
}

/** Returns the same object if the event changes nothing. */
export function track(tracking: Tracking, event: DeviceEvent): Tracking {
  switch (event.type) {
    case "connection":
      return onConnection(tracking, event);
    case "move":
      return follow(tracking, event);
    case "facelets":
      // Other sources are software's own reckoning, so they prove nothing.
      return event.source === "device" ? follow(tracking, event) : tracking;
    default:
      return tracking;
  }
}

/**
 * Call this when events may have been dropped for long with no disconnection, for example
 * when the page was hidden or the phone slept, and then request a snapshot. It treats the
 * pause like a reconnection: not "synced" until a new snapshot arrives, and `movesBetween`
 * gives no list across it. The reason is "missing-moves", unless we were not in sync
 * already. A pause is not a device event, so a replay does not know of it.
 */
export function afterPause(tracking: Tracking): Tracking {
  return cutOff(tracking, tracking.status === "synced" ? "missing-moves" : tracking.reason);
}

/**
 * - "complete": these are the moves done between the two points, each once and in the
 *   order they were done, and the cube itself sent both states. Safe to save, if both
 *   points came from tracking a requested snapshot, the second after the last move. The
 *   top of this file says what can still go unnoticed.
 * - "unconfirmed": the same, but one of the states is only our own reckoning, or an event
 *   since then puts it in doubt. A move lost just before it would not show. Do not save.
 *   If the first point was confirmed, request a snapshot, `track` it, and ask again with
 *   that tracking as the second point. If it was not, no second point can help.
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
 * either are not put on the wrong side of it. Wait for the second to arrive: until then
 * an earlier confirmed point can still say "complete", and that list ends at that point.
 */
export function movesBetween(first: Tracking, second: Tracking): MovesBetween {
  // `second` continues one reading of `first`, not always the one that was shown then.
  const readings = [first, ...first.memory.others.filter(({ state }) => statesEqual(state!, first.state!))];
  const lists = readings.map((reading) => listBetween(reading, second));
  return (
    lists.find(({ status }) => status !== "incomplete") ??
    lists.find((list) => list.status === "incomplete" && list.reason === "awaiting-moves") ??
    lists[0]
  );
}

function listBetween(first: Tracking, second: Tracking): MovesBetween {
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
  const confirmed = first.memory.confirmed && second.memory.confirmed;
  return { status: confirmed ? "complete" : "unconfirmed", moves };
}

function onConnection(t: Tracking, event: ConnectionEvent): Tracking {
  if (t.state) return cutOff(t, "disconnected");
  return cutOff(t, event.status === "connecting" ? t.reason : event.status);
}

/** Gives the event to every reading, and shows the best one. Mostly there is only one. */
function follow(t: Tracking, event: MoveEvent | FaceletsEvent): Tracking {
  const before = [t, ...t.memory.others];
  let readings = before.flatMap((old) =>
    (event.type === "move" ? [onMove(old, event)] : readSnapshot(old, event)).map((now) => ({ old, now })),
  );
  if (readings.length === 1) return readings[0].now;

  // By a snapshot that agrees, or by the last awaited move if it leads to the snapshot before it.
  const hasCaughtUp = ({ old, now }: (typeof readings)[number]) =>
    old.memory.behind !== null && now.memory.behind === null && now.memory.at === old.memory.at && now.discontinuities === old.discontinuities;
  const proven = readings.filter((reading) => (event.type === "move" ? hasCaughtUp(reading) : agrees(reading.old, event)));
  // One reading can take a serial for an old one where another sees that many moves were lost.
  const far = readings.filter(({ old, now }) =>
    event.type === "move"
      ? old.memory.live && !now.memory.live
      : event.deviceSerial !== null && unwrap(event.deviceSerial, old.memory) === null,
  );
  if (proven.length > 0) readings = proven;
  else if (far.length > 0) readings = far;
  const faults = ({ old, now }: (typeof readings)[number]) => [
    now.discontinuities,
    now.status === "synced" ? 0 : 1,
    event.type === "move" && now.state === old.state ? 1 : 0,
  ];
  // Sorting is stable, so of equals the one shown before stays.
  readings.sort((a, b) => {
    const [x, y] = [faults(a), faults(b)];
    return x.map((value, i) => value - y[i]).find((difference) => difference !== 0) ?? 0;
  });
  const kept: Tracking[] = [];
  for (const { now } of readings) {
    // The move that it lacks can no longer come. If it was really lost, the others will show it.
    const hopeless = now.memory.dropped > 0 && kept[0]?.status === "synced";
    if (!hopeless && kept.length < MOST_READINGS && !kept.some((other) => isSame(other, now))) kept.push(now);
  }
  if (kept.length === before.length && kept.every((now, i) => now === before[i])) return t;
  const [best, ...others] = kept.map((now) => (now.memory.others.length > 0 ? update(now, {}, { others: [] }) : now));
  return others.length > 0 ? update(best, {}, { others }) : best;
}

/** Whether nothing that happens from now on can tell these two apart. */
function isSame(a: Tracking, b: Tracking): boolean {
  if (!a.memory.live || !b.memory.live) return a.memory.live === b.memory.live;
  const isSettled = ({ memory }: Tracking) => memory.behind === null && memory.held.size === 0;
  return a.serial === b.serial && isSettled(a) && isSettled(b) && statesEqual(a.state!, b.state!);
}

/** Usually one result. Two if the snapshot says 0 and it is not clear yet whether that is 255. */
function readSnapshot(t: Tracking, event: FaceletsEvent): Tracking[] {
  const asSent = onSnapshot(t, event);
  if (event.deviceSerial === null || (event.deviceSerial & 255) !== 0) return [asSent];
  const { cube, at, log } = t.memory;
  const parsed = parseFacelets(cube, event.facelets);
  if (!parsed.ok) return [asSent];
  const oneEarlier = onSnapshot(t, event, 1);
  const serial = unwrap(event.deviceSerial, t.memory);
  if (at !== null && serial !== null && serial <= at + 1) {
    if (agrees(t, event, 1)) return [oneEarlier];
    // We have the state after move 0, so unless it was adopted as a new start, it is that one or
    // wrong. But if we do not have the move itself, the snapshot can also be from just before it.
    const canBeEarlier = serial <= at && stateAt(t, serial - 1) === null && isOneTurnBefore(parsed.state, stateAt(t, serial));
    if (serial <= at && !canBeEarlier && asSent.memory.log?.numbering === log?.numbering) return [asSent];
  }
  return [asSent, oneEarlier];
}

const isOneTurnBefore = (state: CubeState, next: CubeState | null) =>
  next !== null && OUTER_MOVES.filter(isQuarterTurn).some((move) => statesEqual(applyMove(state, move), next));

/** Whether the snapshot is a state that we know the cube was in, at its serial or `early` moves before. */
function agrees(t: Tracking, event: FaceletsEvent, early?: 0 | 1): boolean {
  const { cube, at } = t.memory;
  const parsed = parseFacelets(cube, event.facelets);
  const says = event.deviceSerial === null ? null : unwrap(event.deviceSerial, t.memory);
  if (!parsed.ok || at === null || says === null) return false;
  if (early === undefined) return agrees(t, event, 0) || ((says & 255) === 0 && agrees(t, event, 1));
  const known = says - early <= at ? stateAt(t, says - early) : null;
  return known !== null && statesEqual(known, parsed.state);
}

function onMove(t: Tracking, event: MoveEvent): Tracking {
  const { live, at, newest, held, dropped, behind, log } = t.memory;
  const { move, deviceSerial } = event;
  if (deviceSerial === null || (live && at === null)) {
    if (!live) return t;
    // A cube that numbers its snapshots but not this move: there is no telling where it goes.
    if (at !== null) return cutOff(t, "missing-moves");
    return update(t, { state: applyMove(t.state!, move), source: "accumulated" }, {});
  }

  const serial = unwrap(deviceSerial, t.memory);
  if (serial === null) return jump(t, event, deviceSerial);
  const nowNewest = Math.max(newest ?? serial, serial);
  if (!live) {
    return update(t, {}, { newest: nowNewest, ...dropOld(hold(held, serial, event), nowNewest, dropped), older: null });
  }

  // A serial that comes back with another move has gone all the way round.
  const known = knownMove(t.memory, serial);
  if (known && known.move !== move) return jump(t, event, deviceSerial);
  if (serial <= at!) {
    return behind && serial > behind.at ? catchUp(t, behind, serial, event) : unconfirm(t);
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
    {
      at: run.at,
      ...dropOld(run.held, nowNewest, dropped),
      log: run.log,
      newest: nowNewest,
      behind: null,
      confirmed: false,
      older: null,
    },
  );
}

/** A move that the adopted snapshot already includes: use it to check that snapshot. */
function catchUp(t: Tracking, behind: Run, serial: number, event: MoveEvent): Tracking {
  // Otherwise the last snapshot may not be the one that these moves check.
  const { confirmed } = t.memory;
  const run = advance({ ...behind, held: hold(behind.held, serial, event) });
  if (run.at !== t.memory.at) return update(t, {}, { behind: run });
  if (statesEqual(run.state, t.state!)) {
    return update(t, confirmed ? { snapshotMatched: true } : {}, { behind: null, log: run.log });
  }
  return update(
    t,
    {
      status: "lost",
      reason: "snapshot-mismatch",
      discontinuities: t.discontinuities + 1,
      ...(confirmed && { snapshotMatched: false }),
    },
    { behind: null },
  );
}

/** `early` is 1 to read a snapshot that says 0 as 255. */
function onSnapshot(t: Tracking, { facelets, deviceSerial }: FaceletsEvent, early: 0 | 1 = 0): Tracking {
  const { cube, live, at, newest, held, behind, log } = t.memory;
  const parsed = parseFacelets(cube, facelets);
  const says = deviceSerial === null ? null : unwrap(deviceSerial, t.memory);
  const serial = says === null ? null : says - early;
  const readsAsOlder = live && at !== null && serial !== null && serial < at;
  if (!parsed.ok) {
    if (readsAsOlder) return unconfirm(update(t, { snapshotMatched: null }, {}));
    const status = t.state ? "lost" : "unknown";
    return update(t, { status, reason: "invalid-facelets", snapshotMatched: null }, { confirmed: false, older: null });
  }
  const { state } = parsed;

  // By what it says, so that both readings of one snapshot count alike.
  const older = says === null || newest === null || says >= newest ? null : { serial: says, count: 1 };
  if (older && t.memory.older?.serial === says) older.count += t.memory.older.count;
  if (deviceSerial !== null && (serial === null || (older && older.count >= BELIEVED))) {
    // Too far from what we have for anything held to be joined to it.
    const fresh = (deviceSerial & 255) - early;
    return adopt(t, state, fresh, { log: newLog(fresh), broke: t.state !== null, matched: null });
  }

  if (!live) {
    const log = serial === null ? null : newLog(serial);
    return adopt(t, state, serial, { held, log, older, broke: t.state !== null, matched: null });
  }
  if (at === null || serial === null) {
    // No serials to compare, so take it to be of this moment.
    const matched = held.size > 0 ? null : statesEqual(t.state!, state);
    const fresh = deviceSerial === null ? null : (deviceSerial & 255) - early;
    const broke = !matched || behind !== null;
    return adopt(t, state, fresh, { log: fresh === null ? null : newLog(fresh), broke, matched });
  }
  if (serial < at) {
    const past = stateAt(t, serial);
    if (past && statesEqual(past, state)) return update(t, { snapshotMatched: null }, { confirmed: false, older });
    const reason = past ? "snapshot-mismatch" : "missing-moves";
    return update(t, { status: "lost", reason, snapshotMatched: past ? false : null }, { confirmed: false, older });
  }
  if (serial === at) {
    const matched = statesEqual(t.state!, state);
    const kept = matched ? { behind, log } : { behind: null, log: restart(log!, at) };
    return adopt(t, state, at, { held, ...kept, older, broke: !matched, matched });
  }
  // Ahead of us because of missing moves, or because it overtook them.
  const last = behind ?? { state: t.state!, at, held: NOTHING_HELD, log: log! };
  const awaiting = held.size === 0 && serial - last.at <= TRUSTED_AHEAD;
  return adopt(t, state, serial, {
    held,
    behind: awaiting ? last : null,
    log: restart(log!, serial),
    older,
    broke: !awaiting,
    matched: null,
  });
}

function unconfirm(t: Tracking): Tracking {
  return t.memory.confirmed ? update(t, {}, { confirmed: false }) : t;
}

function adopt(
  t: Tracking,
  state: CubeState,
  at: number | null,
  how: {
    held?: Held;
    behind?: Run | null;
    log: Log | null;
    older?: Memory["older"];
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
      dropped: 0,
      behind: how.behind ?? null,
      log: run.log,
      confirmed: run.at === at,
      older: how.older ?? null,
    },
  );
}

/** Nothing that arrives from now on can be joined to `state`. Keeps it for display. */
function cutOff(t: Tracking, reason: SyncReason | null): Tracking {
  return update(
    t,
    { status: t.state ? "lost" : "unknown", reason },
    {
      live: false,
      at: null,
      newest: null,
      held: NOTHING_HELD,
      dropped: 0,
      behind: null,
      log: null,
      confirmed: false,
      older: null,
      others: [],
    },
  );
}

/** This move is too far from the others to join them, so many are missing. Start again from it. */
function jump(t: Tracking, event: MoveEvent, deviceSerial: number): Tracking {
  const first = deviceSerial & 255;
  return update(cutOff(t, "missing-moves"), {}, { newest: first, held: new Map([[first, event]]) });
}

/** The unwrapped serial, or null if it is too far from `newest` to be sure. */
function unwrap(serial: number, { newest, behind }: Memory): number | null {
  if (newest === null) return serial & 255;
  const ahead = (serial - newest) & 255;
  if (ahead <= TRUSTED_AHEAD) return newest + ahead;
  const back = 256 - ahead;
  const awaited = behind ? newest - behind.at - 1 : 0;
  return back <= Math.max(TRUSTED_BACK, awaited) ? newest - back : null;
}

function hold(held: Held, serial: number, event: MoveEvent): Held {
  return held.has(serial) ? held : new Map(held).set(serial, event);
}

/**
 * Forgets held moves that would now read as too far back. The gap before them is further
 * back still, so no move can fill it, and no snapshot can lead up to them. This keeps the
 * cost of a move the same however long we are out of sync.
 */
function dropOld(held: Held, newest: number, dropped: number): { held: Held; dropped: number } {
  const kept = new Map([...held].filter(([serial]) => serial >= newest - TRUSTED_BACK));
  return { held: kept, dropped: dropped + held.size - kept.size };
}

function newLog(at: number): Log {
  return { numbering: { from: at }, joined: at, older: null, recent: null };
}

function restart({ numbering }: Log, at: number): Log {
  return { numbering, joined: at, older: null, recent: null };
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

function countMissed({ live, at, newest, held, dropped, behind }: Memory): number | null {
  if (!live || at === null || newest === null) return null;
  if (behind) return at - behind.at - behind.held.size;
  return newest - at - held.size - dropped;
}
