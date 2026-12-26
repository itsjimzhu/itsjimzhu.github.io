// All events here are synthetic.
import { describe, expect, test } from "vitest";
import { OUTER_MOVES, isQuarterTurn, type QuarterTurn } from "../src/cube/moves";
import { applyMove, applyMoves, loadCube, solvedState, toFacelets, type CubeState } from "../src/cube/state";
import { startTracking, track, type Tracking } from "../src/device/tracker";
import type { ConnectionEvent, DeviceEvent, FaceletsEvent } from "../src/device/types";

const cube = await loadCube();
const solved = solvedState(cube);
const TURNS = OUTER_MOVES.filter(isQuarterTurn);

const base = { seq: 0, hostReceivedMs: 0, deviceMs: null };

function move(deviceSerial: number | null, turn: QuarterTurn): DeviceEvent {
  return { ...base, type: "move", move: turn, hostMoveMs: null, deviceSerial };
}

function snapshot(
  deviceSerial: number | null,
  state: CubeState | string,
  source: FaceletsEvent["source"] = "device",
): DeviceEvent {
  const facelets = typeof state === "string" ? state : toFacelets(state);
  return { ...base, type: "facelets", facelets, source, deviceSerial };
}

function connection(status: ConnectionEvent["status"], reason: ConnectionEvent["reason"] = null): DeviceEvent {
  return { ...base, type: "connection", status, info: null, reason };
}

function run(tracking: Tracking, ...events: DeviceEvent[]): Tracking {
  return events.reduce(track, tracking);
}

/** Synced and solved at this serial. */
function solvedAt(serial: number | null): Tracking {
  return run(startTracking(cube), connection("connected"), snapshot(serial, solved));
}

function after(...moves: QuarterTurn[]): CubeState {
  return applyMoves(solved, moves);
}

function check(tracking: Tracking, state: CubeState, rest: Partial<Tracking>) {
  expect(tracking).toMatchObject(rest);
  expect(toFacelets(tracking.state!)).toBe(toFacelets(state));
}

describe("starting", () => {
  test("nothing is known until a device snapshot", () => {
    expect(startTracking(cube)).toMatchObject({ state: null, status: "unknown", reason: null, serial: null });
    const connected = run(startTracking(cube), connection("connecting"), connection("connected"));
    expect(connected).toMatchObject({ state: null, status: "unknown", reason: "connected", missedMoves: null });
    const first = track(connected, snapshot(10, after("R")));
    check(first, after("R"), { status: "synced", reason: "snapshot", serial: 10, source: "device" });
    expect(first).toMatchObject({ missedMoves: 0, discontinuities: 0, snapshotMatched: null });
  });

  test("moves before the first snapshot are used only if it does not include them", () => {
    const early = run(startTracking(cube), move(10, "R"), move(11, "U"));
    expect(early).toMatchObject({ state: null, status: "unknown" });
    check(track(early, snapshot(10, after("R"))), after("R", "U"), { status: "synced", serial: 11, source: "accumulated" });
    check(track(early, snapshot(11, after("R", "U"))), after("R", "U"), { status: "synced", serial: 11, source: "device" });
    check(track(early, snapshot(8, solved)), solved, { status: "lost", reason: "missing-moves", missedMoves: 1 });
  });

  test("from a recorded state and serial", () => {
    const start = { startState: { facelets: toFacelets(after("R")), source: "accumulated", deviceSerial: 268 }, device: null } as const;
    const tracking = startTracking(cube, start);
    check(tracking, after("R"), { status: "synced", serial: 12, source: "accumulated", missedMoves: 0 });
    check(run(tracking, move(12, "R"), move(13, "U")), after("R", "U"), { status: "synced", serial: 13 });
  });

  test("from a state that is not a real cube", () => {
    const start = { startState: { facelets: "nonsense", source: "device", deviceSerial: 1 }, device: null } as const;
    expect(startTracking(cube, start)).toMatchObject({ state: null, status: "unknown", reason: "invalid-facelets" });
  });
});

describe("moves", () => {
  test("in order", () => {
    const end = run(solvedAt(10), move(11, "R"), move(12, "U"), move(13, "F'"));
    check(end, after("R", "U", "F'"), { status: "synced", serial: 13, source: "accumulated", missedMoves: 0, discontinuities: 0 });
  });

  test("a repeated move is applied once", () => {
    const end = run(solvedAt(10), move(11, "R"), move(11, "R"), move(12, "U"), move(11, "R"));
    check(end, after("R", "U"), { status: "synced", serial: 12, discontinuities: 0 });
  });

  test("a recovered move in order leaves no trace", () => {
    // The driver holds 13 back until it has 12, so nothing looks missing.
    const end = run(solvedAt(10), move(11, "R"), move(12 & 255, "U"), move(0x100 + 13, "F"));
    check(end, after("R", "U", "F"), { status: "synced", serial: 13, discontinuities: 0 });
  });

  test("a gap is lost until a new snapshot, even if the move turns up late", () => {
    const gap = run(solvedAt(10), move(11, "R"), move(13, "F"), move(14, "L"));
    check(gap, after("R"), { status: "lost", reason: "missing-moves", serial: 11, missedMoves: 1 });
    const filled = track(gap, move(12, "U"));
    check(filled, after("R", "U", "F", "L"), { status: "lost", reason: "missing-moves", serial: 14, missedMoves: 0 });
    const synced = track(filled, snapshot(14, after("R", "U", "F", "L")));
    check(synced, after("R", "U", "F", "L"), { status: "synced", reason: "snapshot", snapshotMatched: true, discontinuities: 0 });
  });

  test("moves that never arrive are counted, and break continuity", () => {
    const gap = run(solvedAt(10), move(14, "L"));
    expect(gap).toMatchObject({ status: "lost", missedMoves: 3 });
    const synced = track(gap, snapshot(14, after("R", "U", "F", "L")));
    check(synced, after("R", "U", "F", "L"), { status: "synced", reason: "snapshot-mismatch", missedMoves: 0, discontinuities: 1 });
  });

  test("serials wrap, with live 16-bit and recovered 8-bit values", () => {
    const end = run(solvedAt(0x1fe), move(0x1ff, "R"), move(0, "U"), move(0x201, "F"), move(2, "L"));
    check(end, after("R", "U", "F", "L"), { status: "synced", serial: 2, discontinuities: 0 });
    check(run(end, move(0xff, "R"), snapshot(0x1ff, after("R"))), after("R", "U", "F", "L"), { status: "synced", serial: 2 });
    const gap = run(solvedAt(0x1fe), move(0x201, "F"));
    expect(gap).toMatchObject({ status: "lost", missedMoves: 2 });
    check(run(gap, move(0, "U"), move(255, "R")), after("R", "U", "F"), { status: "lost", missedMoves: 0, serial: 1 });
  });

  test("a serial too far away to place is lost, not guessed", () => {
    for (const serial of [10 + 65, 10 + 100, 10 + 191]) {
      const far = track(solvedAt(10), move(serial, "R"));
      expect(far).toMatchObject({ status: "lost", reason: "missing-moves", missedMoves: null, serial: 10 });
      check(track(far, snapshot(serial, after("U"))), after("U"), { status: "synced", serial: serial & 255, discontinuities: 1 });
      check(track(far, snapshot(serial - 1, after("U"))), after("U", "R"), { status: "synced", discontinuities: 1 });
      // One from before the jump cannot be told apart from one after it, so it takes two.
      const old = track(far, snapshot(10, solved));
      expect(old.status).toBe("lost");
    }
  });

  test("a long run of moves stays in sync", () => {
    let tracking = solvedAt(0);
    let truth = solved;
    for (let i = 1; i <= 1000; i++) {
      const turn = TURNS[(i * 7) % TURNS.length];
      truth = applyMove(truth, turn);
      tracking = track(tracking, move(i, turn));
    }
    check(tracking, truth, { status: "synced", serial: 1000 & 255, discontinuities: 0 });
  });
});

describe("snapshots", () => {
  test("one that agrees changes only the evidence", () => {
    const end = run(solvedAt(10), move(11, "R"), snapshot(11, after("R")));
    check(end, after("R"), { status: "synced", reason: "snapshot", source: "device", snapshotMatched: true, discontinuities: 0 });
  });

  test("one that overtakes a move it includes", () => {
    const early = run(solvedAt(10), snapshot(12, after("R", "U")));
    check(early, after("R", "U"), { status: "synced", reason: "snapshot", serial: 12, missedMoves: 2, snapshotMatched: null });
    const one = track(early, move(11, "R"));
    check(one, after("R", "U"), { status: "synced", serial: 12, missedMoves: 1 });
    const both = track(one, move(12, "U"));
    check(both, after("R", "U"), { status: "synced", serial: 12, missedMoves: 0, discontinuities: 0, snapshotMatched: true });
    check(track(both, move(13, "F")), after("R", "U", "F"), { status: "synced", serial: 13, discontinuities: 0 });
    // The awaited moves can also come out of order.
    check(run(early, move(12, "U"), move(11, "R")), after("R", "U"), { status: "synced", missedMoves: 0, discontinuities: 0 });
  });

  test("two in a row can both overtake", () => {
    const end = run(solvedAt(10), snapshot(11, after("R")), snapshot(12, after("R", "U")), move(11, "R"), move(12, "U"));
    check(end, after("R", "U"), { status: "synced", serial: 12, missedMoves: 0, discontinuities: 0 });
  });

  test("moves it includes that never arrive break continuity once a later move comes", () => {
    const early = run(solvedAt(10), snapshot(12, after("R", "U")), move(12, "U"));
    expect(early).toMatchObject({ status: "synced", missedMoves: 1, discontinuities: 0 });
    const end = track(early, move(13, "F"));
    check(end, after("R", "U", "F"), { status: "synced", serial: 13, missedMoves: 0, discontinuities: 1 });
    check(track(end, move(11, "R")), after("R", "U", "F"), { status: "synced", serial: 13, discontinuities: 1 });
  });

  test("one contradicted by the moves it includes is not trusted", () => {
    const end = run(solvedAt(10), snapshot(11, after("L")), move(11, "R"));
    expect(end).toMatchObject({ status: "lost", reason: "snapshot-mismatch", snapshotMatched: false, discontinuities: 1 });
    check(track(end, snapshot(11, after("R"))), after("R"), { status: "synced", serial: 11 });
  });

  test("a stale one never rewinds, whether it agrees or not", () => {
    const now = run(solvedAt(10), move(11, "R"), move(12, "U"));
    expect(track(now, snapshot(11, after("R")))).toBe(now);
    expect(track(now, snapshot(11, after("B")))).toBe(now);
  });

  test("a stale one does not end a loss", () => {
    const filled = run(solvedAt(10), move(12, "U"), move(11, "R"));
    expect(track(filled, snapshot(11, after("R")))).toMatchObject({ status: "lost", serial: 12 });
    const gap = run(solvedAt(10), move(13, "F"));
    expect(track(gap, snapshot(10, solved))).toMatchObject({ status: "lost", missedMoves: 2 });
    check(track(gap, snapshot(11, after("R"))), after("R"), { status: "lost", serial: 11, missedMoves: 1 });
  });

  test("one between a gap and the newest move has that move applied on top", () => {
    const end = run(solvedAt(10), move(13, "F"), snapshot(12, after("R", "U")));
    check(end, after("R", "U", "F"), { status: "synced", serial: 13, source: "accumulated", discontinuities: 1 });
  });

  test("a mismatch is adopted and counted each time", () => {
    const once = run(solvedAt(10), move(11, "R"), snapshot(11, after("L")));
    check(once, after("L"), { status: "synced", reason: "snapshot-mismatch", snapshotMatched: false, discontinuities: 1 });
    check(track(once, snapshot(11, after("B"))), after("B"), { status: "synced", discontinuities: 2 });
  });

  test("one far ahead is adopted and counted", () => {
    const end = run(solvedAt(10), snapshot(110, after("L")), move(111, "R"));
    check(end, after("L", "R"), { status: "synced", serial: 111, discontinuities: 1 });
  });

  test.each(["accumulated", "unknown"] as const)("%s facelets are ignored", (source) => {
    const fresh = startTracking(cube);
    expect(track(fresh, snapshot(10, solved, source))).toBe(fresh);
    const lost = run(solvedAt(10), move(12, "U"));
    expect(track(lost, snapshot(12, after("R", "U"), source))).toBe(lost);
    const synced = solvedAt(10);
    expect(track(synced, snapshot(10, after("R"), source))).toBe(synced);
    expect(track(synced, snapshot(10, "nonsense", source))).toBe(synced);
  });

  test("impossible facelets are not adopted, and need a good snapshot to follow", () => {
    expect(track(startTracking(cube), snapshot(10, "nonsense"))).toMatchObject({ state: null, status: "unknown", reason: "invalid-facelets" });
    const flipped = [...toFacelets(solved)];
    [flipped[7], flipped[19]] = [flipped[19], flipped[7]];
    const bad = track(solvedAt(10), snapshot(10, flipped.join("")));
    check(bad, solved, { status: "lost", reason: "invalid-facelets", serial: 10, snapshotMatched: null });
    const moved = track(bad, move(11, "R"));
    check(moved, after("R"), { status: "lost", serial: 11 });
    check(track(moved, snapshot(11, after("R"))), after("R"), { status: "synced", reason: "snapshot", discontinuities: 0 });
    expect(track(run(solvedAt(10), move(11, "R")), snapshot(10, "nonsense")).status).toBe("synced");
  });
});

describe("reconnecting", () => {
  test.each(["lost", "requested"] as const)("%s: the state is kept but not trusted", (reason) => {
    const gone = run(solvedAt(10), move(11, "R"), connection("disconnected", reason));
    check(gone, after("R"), { status: "lost", reason: "disconnected", missedMoves: null });
    const back = run(gone, connection("connecting"), connection("connected"));
    check(back, after("R"), { status: "lost", reason: "disconnected" });
    // The moves made meanwhile are unknown, so this counts even if the state is the same.
    check(track(back, snapshot(11, after("R"))), after("R"), { status: "synced", reason: "snapshot", discontinuities: 1 });
    check(track(back, snapshot(3, after("L"))), after("L"), { status: "synced", serial: 3, reason: "snapshot-mismatch", discontinuities: 1 });
  });

  test("a move after reconnecting is never applied to the old state", () => {
    const back = run(solvedAt(10), connection("disconnected", "lost"), connection("connected"), move(11, "R"));
    check(back, solved, { status: "lost", serial: 10 });
    check(track(back, snapshot(10, after("U"))), after("U", "R"), { status: "synced", serial: 11, discontinuities: 1 });
  });

  test("moves held or awaited before the cut are forgotten", () => {
    const cut = [connection("disconnected", "lost"), connection("connected"), snapshot(11, after("L"))];
    check(run(solvedAt(10), move(12, "U"), ...cut), after("L"), { status: "synced", serial: 11, missedMoves: 0 });
    check(run(solvedAt(10), snapshot(12, after("U")), ...cut), after("L"), { status: "synced", serial: 11, missedMoves: 0 });
  });

  test("a cancelled first attempt leaves nothing known", () => {
    const end = run(startTracking(cube), connection("connecting"), connection("disconnected", "cancelled"));
    expect(end).toMatchObject({ state: null, status: "unknown", reason: "disconnected" });
  });
});

describe("cubes with no serials", () => {
  test("moves are applied as they arrive", () => {
    const end = run(solvedAt(null), move(null, "R"), move(null, "R"));
    check(end, after("R", "R"), { status: "synced", serial: null, missedMoves: null, source: "accumulated" });
    check(track(end, snapshot(null, after("R", "R"))), after("R", "R"), { status: "synced", source: "device", discontinuities: 0 });
  });

  test("a lost move is found by the next snapshot", () => {
    const end = run(solvedAt(null), move(null, "R"), snapshot(null, after("R", "U")), move(null, "F"));
    check(end, after("R", "U", "F"), { status: "synced", discontinuities: 1 });
  });

  test("moves are ignored until there is a snapshot to apply them to", () => {
    expect(track(startTracking(cube), move(null, "R"))).toMatchObject({ state: null, status: "unknown" });
    const gone = run(solvedAt(null), connection("disconnected", "lost"), connection("connected"), move(null, "R"));
    check(gone, solved, { status: "lost" });
    check(track(gone, snapshot(null, after("L"))), after("L"), { status: "synced", discontinuities: 1 });
  });

  test("an unnumbered event from a cube that numbers others", () => {
    expect(track(solvedAt(10), move(null, "R"))).toMatchObject({ status: "lost", reason: "missing-moves", missedMoves: null });
    const gap = run(solvedAt(10), move(12, "U"), snapshot(null, after("R", "U")));
    check(gap, after("R", "U"), { status: "synced", serial: null, discontinuities: 1 });
    check(track(gap, snapshot(12, after("R", "U"))), after("R", "U"), { status: "synced", serial: 12, discontinuities: 1 });
  });
});

test("other events change nothing, and no event changes the tracking it is given", () => {
  const tracking = run(solvedAt(10), move(12, "U"));
  const before = JSON.stringify({ ...tracking, memory: { ...tracking.memory, cube: null, held: [...tracking.memory.held] } });
  expect(track(tracking, { ...base, type: "battery", percent: 50 })).toBe(tracking);
  run(tracking, move(11, "R"), snapshot(12, after("L")), connection("disconnected", "lost"));
  expect(JSON.stringify({ ...tracking, memory: { ...tracking.memory, cube: null, held: [...tracking.memory.held] } })).toBe(before);
});

/** Mulberry32: small, repeatable and good enough here. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("random moves, losses, recoveries, snapshots and reconnections never give a wrong synced state", () => {
  const totals = { events: 0, synced: 0, lost: 0, wrong: 0, broken: 0, unbroken: 0, overtaken: 0, stale: 0, reconnected: 0, replayed: 0 };

  for (let seed = 1; seed <= 400; seed++) {
    const next = random(seed);
    const chance = (p: number) => next() < p;
    const below = (n: number) => Math.floor(next() * n);
    const pick = <T>(items: readonly T[]) => items[below(items.length)];

    // The real cube. `states[i]` is its state after move `first + i`, by unwrapped serial.
    let first = below(70_000);
    let states = [applyMoves(solved, Array.from({ length: below(20) }, () => pick(TURNS)))];
    const now = () => first + states.length - 1;
    const turn = () => {
      const made = pick(TURNS);
      states.push(applyMove(states.at(-1)!, made));
      return made;
    };
    const wire = (serial: number) => (chance(0.5) ? serial & 255 : serial & 0xffff);

    let tracking = startTracking(cube);
    // The highest serial shown by any event since connecting, and the reported moves.
    let newest = -1;
    let reported = new Set<number>();
    let pending: { event: DeviceEvent; serial: number; isMove: boolean; delay: number }[] = [];
    // Where the moves were last known to be complete, for checking `discontinuities`.
    let mark: { at: number; discontinuities: number } | null = null;
    // A recording that starts at some synced moment, as a controller would start it.
    let recording: { start: Tracking; events: DeviceEvent[] } | null = null;

    const deliver = (event: DeviceEvent) => {
      tracking = track(tracking, event);
      totals.events++;
      if (recording) recording.events.push(event);
      else if (tracking.status === "synced" && chance(0.05)) recording = { start: tracking, events: [] };
      if (tracking.status === "lost") totals.lost++;
      if (tracking.status !== "synced") return;
      totals.synced++;
      // Synced must mean the true state, as of the newest serial anybody has mentioned.
      const right =
        tracking.serial === (newest & 255) && toFacelets(tracking.state!) === toFacelets(states[newest - first]);
      if (!right) totals.wrong++;
      if (tracking.missedMoves !== 0) return;
      if (mark && mark.discontinuities === tracking.discontinuities) {
        totals.unbroken++;
        for (let serial = mark.at + 1; serial <= newest; serial++) if (!reported.has(serial)) totals.wrong++;
      } else if (mark) totals.broken++;
      mark = { at: newest, discontinuities: tracking.discontinuities };
    };
    const show = (serial: number, event: DeviceEvent, isMove: boolean) => {
      if (!isMove && serial > newest) totals.overtaken++;
      if (!isMove && serial < newest) totals.stale++;
      if (isMove) reported.add(serial);
      newest = Math.max(newest, serial);
      deliver(event);
    };

    deliver(connection("connected"));
    for (let step = 0; step < 150; step++) {
      for (const item of pending) item.delay--;
      for (const item of pending.filter(({ delay }) => delay <= 0)) show(item.serial, item.event, item.isMove);
      pending = pending.filter(({ delay }) => delay > 0);

      const roll = next();
      if (roll < 0.7) {
        const event = move(0, turn());
        const serial = now();
        Object.assign(event, { deviceSerial: wire(serial) });
        const fate = next();
        if (fate < 0.8) show(serial, event, true);
        else if (fate < 0.95) pending.push({ event, serial, isMove: true, delay: 1 + below(12) });
        if (chance(0.05)) pending.push({ event, serial, isMove: true, delay: 1 + below(12) });
      } else if (roll < 0.9) {
        const event = snapshot(wire(now()), states.at(-1)!);
        if (chance(0.6)) show(now(), event, false);
        else pending.push({ event, serial: now(), isMove: false, delay: 1 + below(8) });
      } else if (roll < 0.94) {
        deliver(snapshot(wire(now()), pick(states), pick(["accumulated", "unknown"] as const)));
      } else if (roll < 0.96) {
        deliver(snapshot(wire(now()), "U".repeat(54)));
      } else if (roll < 0.98) {
        // A long silent loss, kept under the 192 moves that the tracker cannot notice,
        // and with nothing older still on its way.
        if (pending.length === 0 && newest >= 0) while (now() - newest < 185 && chance(0.99)) turn();
      } else {
        totals.reconnected++;
        deliver(connection("disconnected", "lost"));
        for (let i = below(4); i > 0; i--) turn();
        if (chance(0.5)) {
          // Some cubes may start counting again.
          states = [states.at(-1)!];
          first = below(70_000);
        }
        newest = -1;
        reported = new Set();
        pending = [];
        mark = null;
        deliver(connection("connected"));
      }
    }

    // Read through a cast: TypeScript does not see that `deliver` sets it.
    const made = recording as { start: Tracking; events: DeviceEvent[] } | null;
    if (!made) continue;
    totals.replayed++;
    const { start, events } = made;
    const startState = { facelets: toFacelets(start.state!), source: start.source!, deviceSerial: start.serial };
    const replayed = run(startTracking(cube, { startState, device: null }), ...events);
    // Not `reason`: a replay does not know why the state was in sync before the recording.
    const summary = ({ state, source, serial, status }: Tracking) => [toFacelets(state!), source, serial, status].join();
    expect(summary(replayed)).toBe(summary(tracking));
  }

  expect(totals.wrong).toBe(0);
  // Make sure the run visited what it claims to test.
  for (const [name, count] of Object.entries(totals)) {
    if (name !== "wrong") expect(count, name).toBeGreaterThan(300);
  }
  expect(totals.synced / totals.events).toBeGreaterThan(0.3);
}, 60_000);
