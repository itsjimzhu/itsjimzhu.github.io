// All events here are synthetic.
import { describe, expect, test } from "vitest";
import { OUTER_MOVES, isQuarterTurn, type QuarterTurn } from "../src/cube/moves";
import { applyMove, applyMoves, loadCube, solvedState, toFacelets, type CubeState } from "../src/cube/state";
import { afterPause, movesBetween, startTracking, track, type MovesBetween, type Tracking } from "../src/device/tracker";
import type { ConnectionEvent, DeviceEvent, FaceletsEvent, MoveEvent } from "../src/device/types";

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
    check(synced, after("R", "U", "F", "L"), { status: "synced", reason: "snapshot", snapshotMatched: null, missedMoves: 0, discontinuities: 1 });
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

  test("awaited moves are recognised however far back they are", () => {
    const turns = Array.from({ length: 60 }, (_, i) => TURNS[(i * 5) % TURNS.length]);
    const first = solvedAt(10);
    let tracking = track(first, snapshot(70, after(...turns)));
    turns.forEach((turn, i) => {
      tracking = track(tracking, move(11 + i, turn));
      expect(tracking).toMatchObject({ status: "synced", serial: 70, missedMoves: 59 - i });
    });
    expect(tracking).toMatchObject({ discontinuities: 0, snapshotMatched: true });
    expect(movesBetween(first, tracking)).toMatchObject({ status: "complete", moves: turns.map((move) => ({ move })) });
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

  test("a stale one never rewinds, and one that agrees with our moves leaves us in sync", () => {
    const now = run(solvedAt(10), move(11, "R"), move(12, "U"));
    for (const stale of [snapshot(11, after("R")), snapshot(10, solved), snapshot(11, "nonsense")]) {
      check(track(now, stale), after("R", "U"), { status: "synced", serial: 12, discontinuities: 0 });
    }
  });

  test("a stale one that contradicts our moves gives lost", () => {
    const once = run(solvedAt(10), move(11, "R"), move(12, "U"), snapshot(11, after("B")));
    check(once, after("R", "U"), { status: "lost", reason: "snapshot-mismatch", serial: 12, snapshotMatched: false });
    check(track(once, snapshot(12, after("R", "U"))), after("R", "U"), { status: "synced", serial: 12, discontinuities: 0 });
  });

  test("a stale one that we kept no moves to compare with gives lost", () => {
    const now = run(solvedAt(10), move(13, "F"), snapshot(13, after("R", "U", "F")));
    const end = track(now, snapshot(12, after("R", "U")));
    check(end, after("R", "U", "F"), { status: "lost", reason: "missing-moves", serial: 13, snapshotMatched: null });
  });

  test("a stale one is adopted the fourth time in a row, whether or not it agrees", () => {
    const now = run(solvedAt(10), move(11, "R"), move(12, "U"));
    for (const state of [after("R"), after("B")]) {
      const old = snapshot(11, state);
      const thrice = run(now, old, old, old);
      check(thrice, after("R", "U"), { serial: 12, discontinuities: 0 });
      check(track(thrice, old), state, { status: "synced", serial: 11, discontinuities: 1 });
      // A newer event or another serial starts the count again.
      expect(run(thrice, move(13, "F"), old).serial).toBe(13);
      expect(run(thrice, snapshot(10, solved), old).serial).toBe(12);
    }
  });

  test("snapshotMatched never describes an earlier snapshot than the last", () => {
    const matched = run(solvedAt(10), move(11, "R"), snapshot(11, after("R")), move(12, "U"));
    expect(matched.snapshotMatched).toBe(true);
    for (const old of [snapshot(10, solved), snapshot(10, "nonsense")]) {
      check(track(matched, old), after("R", "U"), { status: "synced", serial: 12, snapshotMatched: null });
    }
    // The snapshot at 12 is proved right, but it was not the last one.
    const overtaken = run(solvedAt(10), snapshot(12, after("R", "U")), snapshot(10, solved), move(11, "R"), move(12, "U"));
    check(overtaken, after("R", "U"), { status: "synced", missedMoves: 0, snapshotMatched: null });
  });

  test("one far away is adopted at once, even if the cube was in that state before", () => {
    // The review's case: an algorithm and its inverse for 192 turns, then the algorithm.
    const algorithm: QuarterTurn[] = ["R", "U", "R'", "D", "R", "U'", "R'", "D'"];
    const inverse: QuarterTurn[] = ["D", "R", "U", "R'", "D'", "R", "U'", "R'"];
    const turns = Array.from({ length: 12 }, () => [...algorithm, ...inverse]).flat();
    const first = run(solvedAt(0), ...turns.map((turn, i) => move(i + 1, turn)), snapshot(192, solved));
    const done = run(first, ...algorithm.map((turn, i) => move(193 + i, turn)), snapshot(200, after(...algorithm)));
    expect(movesBetween(first, done)).toMatchObject({ status: "complete", moves: algorithm.map((move) => ({ move })) });
    for (let lost = 65; lost <= 223; lost++) {
      const end = track(done, snapshot(200 + lost, solved));
      check(end, solved, { status: "synced", serial: (200 + lost) & 255, discontinuities: 1 });
      expect(movesBetween(first, end)).toEqual({ status: "incomplete", reason: "interrupted" });
    }
    // Further on it reads as an old one, but the list is not called complete.
    for (let lost = 224; lost <= 255; lost++) {
      const current = snapshot(200 + lost, solved);
      expect(movesBetween(first, track(done, current)).status, `${lost} lost`).not.toBe("complete");
      check(run(done, current, current, current, current), solved, { status: "synced", serial: (200 + lost) & 255 });
    }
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
    check(track(back, snapshot(3, after("L"))), after("L"), { status: "synced", serial: 3, reason: "snapshot", snapshotMatched: null, discontinuities: 1 });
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

describe("the moves between two points", () => {
  /** "R U", or why there is no list. */
  function list(first: Tracking, second: Tracking): string {
    const result = movesBetween(first, second);
    if (result.status === "incomplete") return result.reason;
    return [result.status, ...result.moves.map(({ move }) => move)].join(" ");
  }

  test("are the original events, and complete once a snapshot confirms the end", () => {
    const first = solvedAt(254);
    const late = { ...move(255, "R"), seq: 9, hostReceivedMs: 900, deviceMs: 40 };
    const early = { ...move(0, "U"), seq: 8, hostReceivedMs: 800, deviceMs: 60, hostMoveMs: 790 };
    const filled = run(first, early, late, late);
    expect(list(first, filled)).toBe("not-synced");
    const second = track(filled, snapshot(0, after("R", "U")));
    const result = movesBetween(first, second);
    expect(result.status).toBe("complete");
    const { moves } = result as { moves: readonly MoveEvent[] };
    expect(moves).toHaveLength(2);
    expect(moves[0]).toBe(late);
    expect(moves[1]).toBe(early);
  });

  test("without a snapshot at the end are unconfirmed", () => {
    const first = solvedAt(10);
    const second = run(first, move(11, "R"), move(12, "U"));
    expect(list(first, second)).toBe("unconfirmed R U");
    // F was lost, and only the snapshot shows it.
    expect(list(first, track(second, snapshot(13, after("R", "U", "F"))))).toBe("awaiting-moves");
    expect(list(first, run(second, snapshot(13, after("R", "U", "F")), move(13, "F")))).toBe("complete R U F");
    expect(list(second, second)).toBe("unconfirmed");
    expect(list(first, first)).toBe("complete");
  });

  test("are unconfirmed if anything puts the end in doubt, until the next snapshot", () => {
    const first = solvedAt(10);
    const second = run(first, move(11, "R"), move(12, "U"), snapshot(12, after("R", "U")));
    expect(list(first, second)).toBe("complete R U");
    for (const old of [snapshot(11, after("R")), snapshot(11, "nonsense"), move(11, "R"), move(9, "L")]) {
      const doubted = track(second, old);
      expect(doubted.status).toBe("synced");
      expect(list(first, doubted)).toBe("unconfirmed R U");
      expect(list(first, track(doubted, snapshot(12, after("R", "U"))))).toBe("complete R U");
    }
  });

  test("are unconfirmed if the first point is not confirmed", () => {
    const first = run(solvedAt(10), move(11, "R"));
    const end = [move(12, "U"), snapshot(12, after("R", "U"))];
    expect(list(first, run(first, ...end))).toBe("unconfirmed U");
    const confirmed = track(first, snapshot(11, after("R")));
    expect(list(confirmed, run(confirmed, ...end))).toBe("complete U");
    const doubted = track(confirmed, move(11, "R"));
    expect(list(doubted, run(doubted, ...end))).toBe("unconfirmed U");
    // A recording does not say whether its start was in doubt.
    const startState = { facelets: toFacelets(after("R")), source: "device", deviceSerial: 11 } as const;
    const replayed = startTracking(cube, { startState, device: null });
    expect(list(replayed, run(replayed, ...end))).toBe("unconfirmed U");
  });

  test("leave out a move that the first point already includes", () => {
    const first = run(solvedAt(10), snapshot(11, after("U")));
    expect(list(first, run(first, move(11, "U"), move(12, "R"), move(13, "F")))).toBe("unconfirmed R F");
    // Even if it never comes.
    expect(list(first, run(first, move(12, "R")))).toBe("unconfirmed R");
  });

  test("leave out moves that a snapshot after a gap already includes", () => {
    const first = run(solvedAt(10), move(12, "U"), snapshot(14, after("R", "U", "F", "L")));
    const second = run(first, move(13, "F"), move(14, "L"), move(15, "D"));
    expect(list(first, second)).toBe("unconfirmed D");
    expect(list(solvedAt(10), second)).toBe("interrupted");
  });

  test("hold a repeated move once", () => {
    const first = solvedAt(10);
    expect(list(first, run(first, move(11, "R"), move(11, "R"), move(12, "U"), move(11, "R")))).toBe("unconfirmed R U");
  });

  test("are not given if one was lost", () => {
    const first = solvedAt(10);
    const gap = run(first, move(11, "R"), move(13, "F"));
    expect(list(first, gap)).toBe("not-synced");
    expect(list(gap, first)).toBe("not-synced");
    const after3 = after("R", "U", "F");
    expect(list(first, track(gap, snapshot(13, after3)))).toBe("interrupted");
    expect(list(first, run(first, snapshot(13, after3), move(14, "L")))).toBe("interrupted");
    expect(list(first, run(first, snapshot(110, after3)))).toBe("interrupted");
  });

  test("are not given across a reconnection, between trackings or backwards", () => {
    const first = solvedAt(10);
    const again = run(first, connection("disconnected", "lost"), connection("connected"), snapshot(10, solved));
    expect(list(first, again)).toBe("interrupted");
    expect(list(first, run(solvedAt(10), move(11, "R")))).toBe("interrupted");
    expect(list(track(first, move(11, "R")), first)).toBe("interrupted");
  });

  test("are not given if they do not lead from one state to the other", () => {
    const first = solvedAt(10);
    expect(list(first, track(first, snapshot(10, after("L"))))).toBe("states-disagree");
    // Two branches of one tracking.
    const other = run(first, move(11, "L"), move(12, "D"));
    expect(list(track(first, move(11, "R")), other)).toBe("states-disagree");
  });

  test("are never given without serials, even if the states agree", () => {
    const first = solvedAt(null);
    expect(list(first, run(first, move(null, "R"), snapshot(null, after("R"))))).toBe("no-serials");
  });

  test("a long session keeps a limited number of moves", () => {
    const start = solvedAt(0);
    let tracking = start;
    let near = start;
    let most = 0;
    for (let i = 1; i <= 6000; i++) {
      tracking = track(tracking, move(i, TURNS[(i * 7) % TURNS.length]));
      if (i === 5000) near = tracking;
      const { older, recent } = tracking.memory.log!;
      most = Math.max(most, (older?.count ?? 0) + (recent?.count ?? 0));
    }
    expect(most).toBe(2000);
    let links = 0;
    for (const start of [tracking.memory.log!.older, tracking.memory.log!.recent]) {
      for (let link = start; link; link = link.previous) links++;
    }
    expect(links).toBe(2000);
    expect(list(start, tracking)).toBe("too-long");
    const wanted = Array.from({ length: 1000 }, (_, i) => TURNS[((5001 + i) * 7) % TURNS.length]);
    expect(list(near, tracking)).toBe(["unconfirmed", ...wanted].join(" "));
  });

  test("can be more than one half of the log holds", () => {
    const first = solvedAt(0);
    const turns = Array.from({ length: 1500 }, (_, i) => TURNS[(i * 7) % TURNS.length]);
    const last = run(first, ...turns.map((turn, i) => move(i + 1, turn)));
    expect(last.memory.log).toMatchObject({ older: { count: 1000 }, recent: { count: 500 } });
    expect(list(first, track(last, snapshot(1500, after(...turns))))).toBe(["complete", ...turns].join(" "));
  });
});

describe("a known pause", () => {
  test("is not in sync until a new snapshot, and no list spans it", () => {
    const first = solvedAt(10);
    const before = run(first, move(11, "R"), snapshot(11, after("R")));
    const paused = afterPause(before);
    check(paused, after("R"), { status: "lost", reason: "missing-moves", serial: 11, missedMoves: null });
    // The very same state and serial, as after exactly 256 moves.
    const back = track(paused, snapshot(11, after("R")));
    check(back, after("R"), { status: "synced", reason: "snapshot", snapshotMatched: null, discontinuities: 1 });
    expect(movesBetween(first, before).status).toBe("complete");
    for (const point of [first, before]) {
      expect(movesBetween(point, back)).toEqual({ status: "incomplete", reason: "interrupted" });
    }
    const end = run(back, move(12, "U"), snapshot(12, after("R", "U")));
    expect(movesBetween(back, end)).toMatchObject({ status: "complete", moves: [{ move: "U" }] });
  });

  test("forgets held and awaited moves, and never applies later ones to the old state", () => {
    const snapshotAfter = snapshot(11, after("L"));
    check(run(afterPause(run(solvedAt(10), move(12, "U"))), snapshotAfter), after("L"), { status: "synced", serial: 11 });
    check(run(afterPause(run(solvedAt(10), snapshot(12, after("U")))), snapshotAfter), after("L"), { missedMoves: 0 });
    const moved = track(afterPause(solvedAt(10)), move(11, "R"));
    check(moved, solved, { status: "lost" });
    check(track(moved, snapshot(10, after("U"))), after("U", "R"), { status: "synced", serial: 11 });
  });

  test("keeps the reason if we were not in sync already", () => {
    expect(afterPause(startTracking(cube))).toMatchObject({ status: "unknown", reason: null });
    const connected = track(startTracking(cube), connection("connected"));
    expect(afterPause(connected)).toMatchObject({ status: "unknown", reason: "connected" });
    const gone = track(solvedAt(10), connection("disconnected", "lost"));
    expect(afterPause(gone)).toMatchObject({ status: "lost", reason: "disconnected" });
  });

  test("works without serials", () => {
    const paused = afterPause(solvedAt(null));
    expect(paused).toMatchObject({ status: "lost", reason: "missing-moves" });
    check(track(paused, snapshot(null, after("L"))), after("L"), { status: "synced", discontinuities: 1 });
  });
});

describe("many moves lost in a row with no event", () => {
  const start = (history: number) => {
    let state = solved;
    let tracking = solvedAt(0);
    for (let i = 1; i <= history; i++) {
      const turn = TURNS[(i * 5) % TURNS.length];
      state = applyMove(state, turn);
      tracking = track(tracking, move(i, turn));
    }
    return { state, tracking };
  };
  const isWrong = (tracking: Tracking, truth: CubeState) =>
    tracking.status === "synced" && toFacelets(tracking.state!) !== toFacelets(truth);
  /** For each number lost: how many current snapshots it takes until the state is right, and whether it was wrong. */
  const recover = (history: number, nextMove: boolean) => {
    let { state, tracking } = start(history);
    const from = tracking;
    const results: { lost: number; wrong: boolean; snapshots: number }[] = [];
    for (let lost = 1; lost <= 330; lost++) {
      state = applyMove(state, TURNS[(lost * 7 + (lost >> 3)) % TURNS.length]);
      let truth = state;
      let serial = history + lost;
      tracking = from;
      if (nextMove) {
        truth = applyMove(state, "R");
        tracking = track(tracking, move(++serial, "R"));
      }
      const wrong = isWrong(tracking, truth);
      let snapshots = 0;
      while (snapshots < 20 && (tracking.status !== "synced" || isWrong(tracking, truth))) {
        tracking = track(tracking, snapshot(serial, truth));
        snapshots++;
      }
      results.push({ lost, wrong, snapshots });
    }
    return results;
  };

  test("one snapshot repairs the state after up to 222, and at most 4 after any number", () => {
    for (const history of [0, 100]) {
      for (const nextMove of [false, true]) {
        const results = recover(history, nextMove);
        for (const { lost, wrong, snapshots } of results) {
          if (nextMove && lost < 223) expect(wrong, `${lost} lost`).toBe(false);
          if (lost < 223) expect(snapshots, `${lost} lost`).toBe(1);
          expect(snapshots, `${lost} lost`).toBeLessThanOrEqual(4);
        }
      }
    }
  });

  test("a still cube is in sync again after 4 snapshots, even if moves were held before", () => {
    const { state, tracking } = start(20);
    // Move 21 is missed and 22 to 41 are held, then many are lost.
    const held = Array.from({ length: 20 }, (_, i) => TURNS[(i * 5) % TURNS.length]);
    const gap = run(tracking, ...held.map((turn, i) => move(22 + i, turn)));
    expect(gap).toMatchObject({ status: "lost", missedMoves: 1 });
    let truth = applyMoves(state, ["B", ...held]);
    for (let lost = 1; lost <= 330; lost++) {
      truth = applyMove(truth, TURNS[(lost * 7) % TURNS.length]);
      const current = snapshot(41 + lost, truth);
      check(run(gap, current, current, current, current), truth, { status: "synced", serial: (41 + lost) & 255 });
    }
  });

  test("moves awaited for more than 64 are given up", () => {
    const { tracking } = start(0);
    const near = run(tracking, snapshot(60, after("R")), snapshot(64, after("L")));
    expect(near).toMatchObject({ status: "synced", missedMoves: 64, discontinuities: 0 });
    const far = track(near, snapshot(65, after("U")));
    expect(far).toMatchObject({ status: "synced", missedMoves: 0, discontinuities: 1 });
    expect(movesBetween(tracking, far)).toEqual({ status: "incomplete", reason: "interrupted" });
  });

  test("while no snapshot comes, only the moves that could still be used are held", () => {
    for (const tracking of [solvedAt(10), startTracking(cube)]) {
      let gap = tracking;
      for (let i = 12; i <= 1000; i++) gap = track(gap, move(i, TURNS[(i * 5) % TURNS.length]));
      expect(gap.memory.held.size).toBe(33);
      if (tracking.state) expect(gap).toMatchObject({ status: "lost", missedMoves: 1 });
      const last = Array.from({ length: 32 }, (_, i) => TURNS[((969 + i) * 5) % TURNS.length]);
      check(track(gap, snapshot(968, after("L"))), after("L", ...last), { status: "synced", serial: 1000 & 255 });
    }
  });

  test("an old serial with a different move gives lost", () => {
    const { tracking } = start(100);
    const known = TURNS[(90 * 5) % TURNS.length];
    expect(track(tracking, move(90, known))).toBe(tracking);
    expect(track(tracking, move(90, known === "R" ? "L" : "R"))).toMatchObject({ status: "lost", reason: "missing-moves" });
  });
});

/** GAN cubes send the state after move 255 with serial 0. The moves themselves are numbered correctly. */
describe("a snapshot from move 255 that says 0", () => {
  const S = after("R");
  /** What the cube sends after move 255 and then these. */
  const sent = (serial: number, ...moves: QuarterTurn[]) => snapshot(serial, after("R", ...moves));
  const at254 = solvedAt(254);
  const fine = { status: "synced", discontinuities: 0 } as const;

  /** Runs the events, and checks that it is in sync without a break after every one. */
  function smooth(tracking: Tracking, ...events: DeviceEvent[]): Tracking {
    return events.reduce((before, event) => {
      const now = track(before, event);
      expect(now).toMatchObject(fine);
      return now;
    }, tracking);
  }

  test("confirms our state, also several times in a row, and the next moves follow", () => {
    const end = smooth(at254, move(255, "R"), sent(0));
    check(end, S, { ...fine, serial: 255, source: "device", missedMoves: 0, snapshotMatched: true });
    expect(movesBetween(at254, end)).toMatchObject({ status: "complete", moves: [{ move: "R" }] });
    const paused = smooth(end, sent(0), sent(0), sent(0), sent(0), sent(0));
    check(paused, S, { serial: 255, snapshotMatched: true });
    const later = smooth(paused, move(0, "U"), sent(0, "U"), move(1, "F"), sent(1, "U", "F"));
    check(later, after("R", "U", "F"), { serial: 1, snapshotMatched: true, missedMoves: 0 });
    for (const point of [end, paused]) {
      expect(movesBetween(point, later)).toMatchObject({ status: "complete", moves: [{ move: "U" }, { move: "F" }] });
    }
  });

  test("can come before move 255, and before the one before it", () => {
    for (const [first, turns] of [[solvedAt(254), []], [solvedAt(253), ["B"]]] as [Tracking, QuarterTurn[]][]) {
      const moves = [...turns, "R" as const];
      const states = (...more: QuarterTurn[]) => after(...moves, ...more);
      const early = smooth(first, snapshot(0, states()), snapshot(0, states()));
      const arrived = smooth(early, ...moves.map((turn, i) => move(256 - moves.length + i, turn)));
      check(arrived, states(), { serial: 255, missedMoves: 0, snapshotMatched: true });
      const end = smooth(arrived, move(0, "U"), snapshot(0, states("U")));
      expect(movesBetween(first, end)).toMatchObject({ status: "complete", moves: [...moves, "U"].map((move) => ({ move })) });
      expect(movesBetween(early, end)).toMatchObject({ status: "complete", moves: [{ move: "U" }] });
      // Moves 0 and 255 in the wrong order.
      if (turns.length === 0) check(run(early, move(0, "U"), move(255, "R"), snapshot(0, states("U"))), states("U"), { status: "synced", serial: 0 });
    }
  });

  test("can come late, after move 0 or more", () => {
    const end = smooth(at254, move(255, "R"), move(0, "U"), sent(0), move(1, "F"), sent(0));
    check(end, after("R", "U", "F"), { serial: 1 });
    expect(movesBetween(at254, end).status).toBe("unconfirmed");
    expect(movesBetween(at254, smooth(end, sent(1, "U", "F")))).toMatchObject({ status: "complete", moves: { length: 3 } });
  });

  test("can be the first one after connecting: move 0 is a new one", () => {
    const connected = track(startTracking(cube), connection("connected"));
    for (const again of [[], [sent(0), sent(0)]]) {
      const first = smooth(connected, sent(0), ...again);
      const moved = smooth(first, move(0, "U"));
      check(moved, after("R", "U"), { serial: 0, missedMoves: 0 });
      // An old one now changes nothing.
      const end = smooth(moved, sent(0), move(1, "F"), sent(1, "U", "F"));
      check(end, after("R", "U", "F"), { serial: 1, snapshotMatched: true });
      expect(movesBetween(first, end)).toMatchObject({ status: "complete", moves: [{ move: "U" }, { move: "F" }] });
    }
  });

  test("can be the first one after reconnecting or a pause", () => {
    const before = run(solvedAt(100), move(101, "L"));
    for (const cut of [run(before, connection("disconnected", "lost"), connection("connected")), afterPause(before)]) {
      const first = track(cut, sent(0));
      check(first, S, { status: "synced", discontinuities: 1 });
      const end = run(first, move(0, "U"), sent(0, "U"));
      check(end, after("R", "U"), { status: "synced", discontinuities: 1, snapshotMatched: true });
      expect(movesBetween(first, end)).toMatchObject({ status: "complete", moves: [{ move: "U" }] });
    }
  });

  test("can be the start of a recording", () => {
    const startState = { facelets: toFacelets(S), source: "device", deviceSerial: 0 } as const;
    const start = startTracking(cube, { startState, device: null });
    check(smooth(start, move(0, "U"), sent(0, "U")), after("R", "U"), { serial: 0, snapshotMatched: true });
    check(smooth(start, move(1, "F"), sent(1, "F")), after("R", "F"), { serial: 1, snapshotMatched: true });
    // Our own reckoning is numbered correctly.
    const reckoned = startTracking(cube, { startState: { ...startState, source: "accumulated" }, device: null });
    check(smooth(reckoned, move(0, "U")), S, { serial: 0 });
  });

  test("is not every one that says 0: a right one works before and after move 0", () => {
    const at255 = smooth(at254, move(255, "R"), sent(0));
    const usual = smooth(at255, move(0, "U"), sent(0, "U"));
    check(usual, after("R", "U"), { serial: 0, source: "device", snapshotMatched: true });
    const early = smooth(at255, sent(0, "U"));
    check(early, after("R", "U"), { serial: 0, missedMoves: 1, snapshotMatched: null });
    expect(movesBetween(at254, early)).toEqual({ status: "incomplete", reason: "awaiting-moves" });
    const both = smooth(early, move(0, "U"));
    check(both, after("R", "U"), { serial: 0, missedMoves: 0, snapshotMatched: true });
    expect(movesBetween(at254, both)).toMatchObject({ status: "complete", moves: { length: 2 } });
    // Before move 255 too.
    const first = smooth(at254, sent(0, "U"), move(255, "R"), move(0, "U"));
    check(first, after("R", "U"), { serial: 0, missedMoves: 0, snapshotMatched: true });
    // As the first one, with no move 0 to come, or with a late one that it includes.
    const connected = track(startTracking(cube), connection("connected"));
    check(smooth(connected, sent(0), move(1, "F"), sent(1, "F")), after("R", "F"), { serial: 1, snapshotMatched: true });
    check(smooth(connected, sent(0, "U"), move(0, "U"), move(1, "F"), sent(1, "U", "F")), after("R", "U", "F"), { serial: 1 });
  });

  test("does not hide that move 0 was lost", () => {
    const at255 = smooth(at254, move(255, "R"), sent(0));
    // The state after it shows that it is missing, and it never comes.
    const early = track(at255, sent(0, "U"));
    expect(early.missedMoves).toBe(1);
    expect(track(early, move(1, "F")).discontinuities).toBe(1);
    // A later move shows it.
    const gap = track(at255, move(1, "F"));
    check(gap, S, { status: "lost", reason: "missing-moves", missedMoves: 1 });
    check(track(gap, sent(1, "U", "F")), after("R", "U", "F"), { status: "synced", discontinuities: 1 });
    // After connecting there is nothing to tell by until the next state.
    const first = run(startTracking(cube), connection("connected"), sent(0));
    const end = run(first, move(1, "F"), sent(1, "U", "F"));
    check(end, after("R", "U", "F"), { status: "synced", discontinuities: 1 });
    expect(movesBetween(first, end).status).toBe("incomplete");
  });

  test("does not hide that move 255 was lost", () => {
    const end = run(at254, sent(0), move(0, "U"), sent(0, "U"), move(1, "F"));
    check(end, after("R", "U", "F"), { status: "synced", serial: 1 });
    expect(end.discontinuities).toBeGreaterThan(0);
    expect(movesBetween(at254, end).status).toBe("incomplete");
  });

  test("does not hide a real mismatch at 255", () => {
    const wrong = after("L", "D", "B");
    const at255 = smooth(at254, move(255, "R"));
    const claimed = track(at255, snapshot(0, wrong));
    // It can still be the state after move 0, so nothing is confirmed until that comes.
    expect(claimed).toMatchObject({ missedMoves: 1, snapshotMatched: null });
    expect(movesBetween(at254, claimed)).toEqual({ status: "incomplete", reason: "awaiting-moves" });
    const next = track(claimed, move(0, "U"));
    expect(next.discontinuities).toBe(1);
    expect(movesBetween(at254, next).status).toBe("incomplete");
    // It goes on from what the cube says, without counting it twice.
    const truth = applyMove(wrong, "U");
    check(track(next, snapshot(0, truth)), truth, { status: "synced", discontinuities: 1 });
    // One that is wrong at 0, too.
    const at0 = smooth(at255, sent(0), move(0, "U"), sent(0, "U"));
    check(track(at0, snapshot(0, wrong)), wrong, { status: "synced", reason: "snapshot-mismatch", discontinuities: 1 });
  });

  test("random runs across the wrap: no break unless a cube without the fault has one, and none is hidden", () => {
    const totals = { runs: 0, at255: 0, broken: 0, unbroken: 0, complete: 0 };
    for (let seed = 1; seed <= 1500; seed++) {
      const next = random(seed);
      const chance = (p: number) => next() < p;
      const below = (n: number) => Math.floor(next() * n);
      // A third without trouble, a third with late events and a third with lost turns as well.
      const late = seed % 3 === 0 ? 0 : 0.25;
      const lost = seed % 3 === 2 ? 0.08 : 0;
      let serial = 244 + below(14);
      let truth = solved;
      const turns: QuarterTurn[] = [];
      let pending: { event: DeviceEvent; delay: number }[] = [];
      let faulty = track(startTracking(cube), connection("connected"));
      let right = faulty;
      let first: { point: Tracking; made: number } | null = null;
      const deliver = (event: DeviceEvent) => {
        const isAt255 = event.type === "facelets" && event.deviceSerial === 255;
        if (isAt255) totals.at255++;
        right = track(right, event);
        faulty = track(faulty, isAt255 ? { ...event, deviceSerial: 0 } : event);
        if (!late) expect(faulty, `seed ${seed}`).toMatchObject(fine);
      };
      const turn = () => {
        const made = TURNS[below(TURNS.length)];
        truth = applyMove(truth, made);
        turns.push(made);
        return move(++serial, made);
      };
      deliver(snapshot(serial, truth));
      for (let step = 8 + below(40); step > 0; step--) {
        for (const item of pending) item.delay--;
        for (const { event } of pending.filter(({ delay }) => delay <= 0)) deliver(event);
        pending = pending.filter(({ delay }) => delay > 0);
        const event = chance(0.6) ? turn() : snapshot(serial, truth);
        if (event.type === "move" && chance(lost)) continue;
        if (chance(late)) pending.push({ event, delay: 1 + below(4) });
        else deliver(event);
        if (!first && event.type === "facelets" && faulty.source === "device" && pending.length === 0) first = { point: faulty, made: turns.length };
      }
      for (const { event } of pending) deliver(event);
      for (let i = 0; i < 2; i++) {
        deliver(turn());
        deliver(snapshot(serial, truth));
      }

      totals.runs++;
      check(faulty, truth, { status: "synced", serial: serial & 255 });
      expect(faulty.discontinuities > 0, `seed ${seed}`).toBe(right.discontinuities > 0);
      expect(faulty.discontinuities, `seed ${seed}`).toBeLessThanOrEqual(right.discontinuities);
      totals[faulty.discontinuities > 0 ? "broken" : "unbroken"]++;
      const list = first && movesBetween(first.point, faulty);
      if (list?.status !== "complete") continue;
      totals.complete++;
      expect(list.moves.map(({ move }) => move)).toEqual(turns.slice(first!.made));
    }
    for (const [name, count] of Object.entries(totals)) expect(count, name).toBeGreaterThan(300);
  }, 60_000);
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

test("random moves, losses, recoveries, snapshots, pauses and reconnections never give a wrong synced state", () => {
  const lists: Record<MovesBetween["status"], number> = { complete: 0, unconfirmed: 0, incomplete: 0 };
  const reasons = new Set<string>();
  const totals = { events: 0, synced: 0, lost: 0, wrong: 0, broken: 0, unbroken: 0, overtaken: 0, stale: 0, reconnected: 0, paused: 0, replayed: 0 };

  for (let seed = 1; seed <= 400; seed++) {
    const next = random(seed);
    const chance = (p: number) => next() < p;
    const below = (n: number) => Math.floor(next() * n);
    const pick = <T>(items: readonly T[]) => items[below(items.length)];

    // The real cube. `states[i]` is its state after move `first + i`, by unwrapped serial.
    let first = below(70_000);
    let states = [applyMoves(solved, Array.from({ length: below(20) }, () => pick(TURNS)))];
    let turns: QuarterTurn[] = [];
    const now = () => first + states.length - 1;
    const turn = () => {
      const made = pick(TURNS);
      turns.push(made);
      states.push(applyMove(states.at(-1)!, made));
      return made;
    };
    const wire = (serial: number) => (chance(0.5) ? serial & 255 : serial & 0xffff);

    let tracking = startTracking(cube);
    // The highest serial shown by any event since connecting, and the reported moves.
    let newest = -1;
    let reported = new Set<number>();
    let points: { tracking: Tracking; at: number }[] = [];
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
      for (const { tracking: point, at } of points) {
        const list = movesBetween(point, tracking);
        lists[list.status]++;
        if (list.status === "incomplete") reasons.add(list.reason);
        else if (list.moves.map(({ move }) => move).join() !== turns.slice(at - first, newest - first).join()) totals.wrong++;
      }
      // Mostly points that can lead to a "complete" list.
      if (chance(tracking.source === "device" ? 0.5 : 0.05)) points = [...points.slice(-3), { tracking, at: newest }];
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
        // A long silent loss, kept under the 223 moves that the tracker cannot notice,
        // and with nothing older still on its way.
        if (pending.length === 0 && newest >= 0) while (now() - newest < 215 && chance(0.99)) turn();
      } else if (roll < 0.982) {
        // One of any length is safe if the tracker is told. A replay is not told.
        if (pending.length > 0 || newest < 0) continue;
        for (let i = below(600); i > 0; i--) turn();
        tracking = afterPause(tracking);
        totals.paused++;
        recording = null;
      } else {
        totals.reconnected++;
        deliver(connection("disconnected", "lost"));
        for (let i = below(4); i > 0; i--) turn();
        if (chance(0.5)) {
          // Some cubes may start counting again.
          states = [states.at(-1)!];
          turns = [];
          first = below(70_000);
        }
        newest = -1;
        reported = new Set();
        points = [];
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
    if (name !== "wrong") expect(count, name).toBeGreaterThan(name === "paused" ? 30 : 300);
  }
  expect(totals.synced / totals.events).toBeGreaterThan(0.3);
  const asked = lists.complete + lists.unconfirmed + lists.incomplete;
  expect(asked).toBeGreaterThan(10_000);
  expect(lists.complete / asked).toBeGreaterThan(0.05);
  expect(lists.unconfirmed / asked).toBeGreaterThan(0.1);
  expect([...reasons].sort()).toEqual(["awaiting-moves", "interrupted"]);
}, 60_000);
