// @vitest-environment jsdom
// The cube in 3D, compared with a separate calculation: see cube-3d-kit.ts. The recording is the owner's
// real cube, which he approved. Everything else is made up.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { HOLDS, type Hold } from "../src/algs/hold";
import { readCapture } from "../src/capture/file";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMove, applyMoves, loadCube, solvedState, toFacelets, type CubeState } from "../src/cube/state";
import type { LabState } from "../src/app/types";
import type { GyroEvent } from "../src/device/types";
import { Cube3D } from "../src/ui/cube/Cube3D";
import { LOOK_KEY } from "../src/ui/cube/look";
import { BEHIND_MS } from "../src/ui/cube/motion";
import { Lab } from "../src/ui/lab/Lab";
import { createFakeHold } from "../src/ui/lab/preview/fakeHold";
import { createFakeLab, type FakeLab } from "../src/ui/lab/preview/fakeLab";
import { emptyState, scenarios } from "../src/ui/lab/preview/scenarios";
import { drawn, expected, partWay, worst, type Look } from "./cube-3d-kit";
import text from "./fixtures/recorded/2026-12-27-simple.json?raw";

const puzzle = await loadCube();
const HIS: Hold = { top: "U", front: "L" };
const SCRAMBLED = toFacelets(applyMoves(solvedState(puzzle), ["R", "U", "F'", "L", "D", "B'", "R", "U'"]));
/** Widths of a piece. The transforms in the page are rounded. */
const CLOSE = 0.01;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

const about = (x: number, y: number, z: number, degrees: number): Look => {
  const [s, c] = [Math.sin((degrees * Math.PI) / 360), Math.cos((degrees * Math.PI) / 360)];
  const size = Math.hypot(x, y, z);
  return { x: (x / size) * s, y: (y / size) * s, z: (z / size) * s, w: c };
};
let seq = 1000;
const sample = (quaternion: Look): GyroEvent => ({ type: "gyro", seq: seq++, hostReceivedMs: performance.now(), deviceMs: null, quaternion, angularVelocity: null });

function send(lab: FakeLab, ...looks: Look[]) {
  const gyro = looks.map(sample);
  act(() => lab.set({ gyro: gyro.at(-1)!, log: { ...lab.getState().log, gyro: [...lab.getState().log.gyro, ...gyro] } }));
}
const quiet: LabState = { ...scenarios.connected, gyro: null, log: { events: [], gyro: [] } };
const withState = (facelets: string): LabState => ({ ...quiet, cube: { ...quiet.cube, current: { facelets, source: "device" as const, deviceSerial: 1 } } });

function show(state = withState(SCRAMBLED), hold: Hold = HIS) {
  const lab = createFakeLab(state);
  const holding = createFakeHold(hold);
  render(<Lab lab={lab} holding={holding} />);
  return { lab, holding };
}
const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const caption = () => document.querySelector("figcaption")!.textContent;
const stage = () => document.querySelector(".cube-3d-stage")!;
function drag(right: number, down: number) {
  fireEvent.pointerDown(stage(), { clientX: 100, clientY: 100, pointerId: 1 });
  fireEvent.pointerMove(stage(), { clientX: 100 + right, clientY: 100 + down, pointerId: 1 });
  fireEvent.pointerUp(stage(), { pointerId: 1 });
  pass(20);
}
/** Where the stickers should be once the cube has turned from one look to the other. */
const afterLook = (facelets: string, now: Look, zero: Look, hold = HIS) => expected(facelets, hold, partWay(now, now, 0), zero);

/** Stands in for the browser's report of what is on the screen. Give it all the entries of one call. */
function watched() {
  let call = (_: { isIntersecting: boolean }[]) => {};
  vi.stubGlobal("IntersectionObserver", class {
    constructor(given: typeof call) {
      call = given;
    }
    observe() {}
    disconnect() {}
  });
  return (...entries: boolean[]) => act(() => call(entries.map((isIntersecting) => ({ isIntersecting }))));
}
function hidePage(hidden: boolean) {
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
}

describe("standing still", () => {
  test("every sticker is in its place in each of the 24 holds", () => {
    for (const hold of HOLDS) {
      render(<Cube3D facelets={SCRAMBLED} hold={hold} />);
      expect(worst(drawn(), expected(SCRAMBLED, hold)), `${hold.top} on top, ${hold.front} in front`).toBeLessThan(CLOSE);
      cleanup();
    }
  });

  test("top, front and right face the viewer", () => {
    render(<Cube3D facelets={SOLVED_FACELETS} hold={HIS} />);
    expect(new Set(drawn().filter(({ facing }) => facing[2] > 0.2).map(({ colour }) => colour))).toEqual(new Set(["U", "L", "F"]));
  });

  test("a screen reader gets all six sides, however the picture is turned", () => {
    const { lab } = show();
    const label = () => screen.getByRole("img").getAttribute("aria-label");
    const words = label();
    expect(words).toMatch(/^Cube stickers\. Up: .*Right: .*Front: .*Down: .*Left: .*Back: /);
    send(lab, about(1, 0, 0, 0));
    send(lab, about(1, 0, 0, 90));
    pass(1000);
    expect(label()).toBe(words);
    tap("Flat picture");
    expect(label()).toBe(words);
  });

  test("dragging looks at the other sides, and Reset goes back exactly", () => {
    show();
    const stage = document.querySelector(".cube-3d-stage")!;
    const before = drawn();
    fireEvent.pointerDown(stage, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(stage, { clientX: 300, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    pass(20);
    const front = () => new Set(drawn().filter(({ facing }) => facing[2] > 0.2).map(({ colour }) => colour));
    expect(front().has("D")).toBe(true);
    fireEvent.pointerMove(stage, { clientX: 0, clientY: 0, pointerId: 1 });
    tap("Reset");
    pass(20);
    expect(drawn()).toEqual(before);
  });

  test("however far it is dragged up or down, it never turns over", () => {
    show();
    /** How far the top of the cube points down on the screen: -1 is straight up. */
    const top = () => drawn()[4].facing[1];
    for (const down of [60, 200, 200, 400, -100, -300, -300, -700]) {
      drag(0, down);
      expect(top(), `after ${down}`).toBeLessThan(0.01);
    }
    // From straight above to well below.
    drag(0, 2000);
    expect(drawn()[4].facing[2]).toBeGreaterThan(0.99);
    drag(0, -2000);
    expect(drawn()[4].facing[2]).toBeLessThan(-0.5);
  });
});

describe("turns", () => {
  const states = (moves: QuarterTurn[]) => moves.reduce<CubeState[]>((all, move) => [...all, applyMove(all.at(-1)!, move)], [solvedState(puzzle)]).map(toFacelets);
  const view = (facelets: string) => <Cube3D facelets={facelets} hold={HIS} />;

  test("a side turns from where it was to where it is, and is never seen in between by a jump", () => {
    for (const move of ["U", "R'", "F", "D'", "L", "B'"] as const) {
      const [old, now] = states([move]);
      const { rerender } = render(view(old));
      rerender(view(now));
      // The colours in the page are the new ones at once. The picture still shows the old state.
      expect(worst(drawn(), expected(old, HIS)), move).toBeLessThan(CLOSE);
      let last = drawn();
      for (let ms = 0; ms < BEHIND_MS + 20; ms += 16) {
        pass(16);
        const next = drawn();
        const step = Math.max(...next.map((each, i) => Math.hypot(...each.at.map((v, k) => v - last[i].at[k]))));
        expect(step, `${move} at ${ms}`).toBeLessThan(0.65);
        last = next;
      }
      expect(worst(drawn(), expected(now, HIS)), move).toBeLessThan(CLOSE);
      cleanup();
    }
  });

  test.each([[56], [20], [5], [1]])("turns %i ms apart are all drawn, and the last one is done in time", (gap) => {
    const all = states(["R", "U", "R'", "L", "L", "F'", "D", "B", "U'", "R"]);
    const { rerender } = render(view(all[0]));
    for (const facelets of all.slice(1)) {
      rerender(view(facelets));
      pass(gap);
    }
    pass(BEHIND_MS + 20 - gap);
    expect(worst(drawn(), expected(all.at(-1)!, HIS))).toBeLessThan(CLOSE);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("fast turns are shown in order: after each one there is a moment with exactly that state", () => {
    const all = states(["R", "U", "F'", "D"]);
    const { rerender } = render(view(all[0]));
    const seen = new Set<number>();
    const look = () => all.forEach((facelets, i) => worst(drawn(), expected(facelets, HIS)) < 0.25 && seen.add(i));
    for (const facelets of all.slice(1)) {
      rerender(view(facelets));
      for (let i = 0; i < 5; i++) look(), pass(16);
    }
    for (let i = 0; i < 10; i++) look(), pass(16);
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  test("two turns that wait are both undone, the last one first", () => {
    const all = states(["R", "U", "F'"]);
    const { rerender } = render(view(all[0]));
    for (const facelets of all.slice(1)) rerender(view(facelets));
    expect(worst(drawn(), expected(all[0], HIS))).toBeLessThan(CLOSE);
    cleanup();
    // The same if they come as one change.
    const again = render(view(all[0]));
    again.rerender(view(all[2]));
    expect(worst(drawn(), expected(all[0], HIS))).toBeLessThan(CLOSE);
    pass(BEHIND_MS + 20);
    expect(worst(drawn(), expected(all[2], HIS))).toBeLessThan(CLOSE);
  });

  test("a state that no single turn explains is shown at once", () => {
    const { rerender } = render(view(SOLVED_FACELETS));
    rerender(view(SCRAMBLED));
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeLessThan(CLOSE);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("nothing moves for someone who asked for less movement", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
    const [old, now] = states(["R"]);
    render(view(old)).rerender(view(now));
    expect(worst(drawn(), expected(now, HIS))).toBeLessThan(CLOSE);
  });

  test.each<QuarterTurn>(["R", "R'", "U", "U'", "B'"])("two turns %s that come at once are drawn in the direction in which they were made", (move) => {
    const [old, between, now] = states(["F", move, move]).slice(1);
    const { rerender } = render(<Cube3D facelets={old} hold={HIS} lastTurn="F" />);
    rerender(<Cube3D facelets={now} hold={HIS} lastTurn={move} />);
    let passed = Infinity;
    for (let i = 0; i < BEHIND_MS + 20; i += 4) {
      passed = Math.min(passed, worst(drawn(), expected(between, HIS)));
      pass(4);
    }
    // On the way it is as after one of them, as near as a frame comes to that. The other way round it is over 2 off.
    expect(passed).toBeLessThan(0.5);
    expect(worst(drawn(), expected(now, HIS))).toBeLessThan(CLOSE);
  });

  test("in the Lab the turns that the cube reported say which way it went", () => {
    const all = states(["R'", "R'"]);
    const { lab } = show(withState(all[0]));
    const { cube } = withState(all[2]);
    act(() => lab.set({ cube: { ...cube, lastMove: { type: "move", seq: 900, hostReceivedMs: performance.now(), deviceMs: null, move: "R'" } as LabState["cube"]["lastMove"] } }));
    let passed = Infinity;
    for (let i = 0; i < BEHIND_MS; i += 4) {
      passed = Math.min(passed, worst(drawn(), expected(all[1], HIS)));
      pass(4);
    }
    expect(passed).toBeLessThan(0.5);
  });
});

describe("out of sight", () => {
  const [solved, afterR, afterRU] = (["R", "U"] as const)
    .reduce<CubeState[]>((all, move) => [...all, applyMove(all.at(-1)!, move)], [solvedState(puzzle)])
    .map(toFacelets);
  const turnTo = (lab: FakeLab, facelets: string) => act(() => lab.set({ cube: withState(facelets).cube }));
  const zero = about(0, 0, 1, 0);

  /** The two ways to be out of sight. */
  const ways: [string, () => (seen: boolean) => void][] = [
    ["another section is open", watched],
    ["the page is hidden", () => (seen) => hidePage(!seen)],
  ];
  test.each(ways)("%s: nothing is drawn, and then it is right at once", (_, prepare) => {
    const see = prepare();
    const { lab } = show(withState(solved));
    send(lab, zero);
    pass(200);
    see(false);
    const frames = vi.spyOn(globalThis, "requestAnimationFrame");
    for (let i = 1; i <= 20; i++) {
      send(lab, about(0, 0, 1, i * 4));
      pass(90);
    }
    pass(200);
    turnTo(lab, afterR);
    expect(frames).not.toHaveBeenCalled();
    pass(3000);
    see(true);
    expect(worst(drawn(), afterLook(afterR, about(0, 0, 1, 80), zero))).toBeLessThan(CLOSE);
  });

  test.each(ways)("%s in the middle of a turn: right when it is seen again", (_, prepare) => {
    const see = prepare();
    const { lab } = show(withState(solved));
    turnTo(lab, afterR);
    pass(60);
    see(false);
    turnTo(lab, afterRU);
    pass(3000);
    see(true);
    expect(worst(drawn(), expected(afterRU, HIS))).toBeLessThan(CLOSE);
  });

  test("gone and back in one call: it counts as seen, and turns and the gyro are still drawn", () => {
    const tell = watched();
    const { lab } = show(withState(solved));
    tell(true);
    send(lab, zero);
    turnTo(lab, afterR);
    pass(60);
    tell(false, true);
    pass(BEHIND_MS);
    expect(worst(drawn(), expected(afterR, HIS))).toBeLessThan(CLOSE);
    turnTo(lab, afterRU);
    send(lab, about(0, 0, 1, 50));
    pass(BEHIND_MS + 40);
    expect(worst(drawn(), afterLook(afterRU, about(0, 0, 1, 50), zero))).toBeLessThan(CLOSE);
  });

  test("back and gone in one call: it counts as not seen", () => {
    const tell = watched();
    const { lab } = show(withState(solved));
    send(lab, zero);
    pass(200);
    tell(true, false);
    const frames = vi.spyOn(globalThis, "requestAnimationFrame");
    send(lab, about(0, 0, 1, 50));
    turnTo(lab, afterR);
    expect(frames).not.toHaveBeenCalled();
  });
});

describe("with a gyro", () => {
  const read = readCapture(text);
  if (!read.ok) throw new Error(read.problems.join());
  const { capture } = read;
  /** As in the study: of two samples that come together the first counts. */
  const looks: { at: number; look: Look }[] = [];
  let latest = -Infinity;
  for (const event of capture.events) {
    if (event.type !== "gyro") continue;
    if (event.hostReceivedMs - latest > 15) looks.push({ at: event.hostReceivedMs, look: event.quaternion });
    latest = event.hostReceivedMs;
  }

  test.each<[Hold, number]>([
    [HIS, 9000],
    [{ top: "R", front: "B" }, 0],
  ])("the owner's recording in the hold %o, reset after %i ms: every sticker is where a separate calculation puts it", (hold, resetAfter) => {
    const start = capture.startedAtHostMs;
    vi.advanceTimersByTime(start - performance.now());
    let state = solvedState(puzzle);
    const { lab } = show(withState(toFacelets(state)), hold);
    const turns: { at: number; after: string }[] = [{ at: -Infinity, after: toFacelets(state) }];
    let zero: Look | null = null;
    let zeroAt = 0;
    let checked = 0;
    let turned = 0;
    let nextCheck = start + 500;
    const check = () => {
      const now = performance.now();
      // Part of the way through a turn there is nothing to compare with.
      if (!zero || now - zeroAt < BEHIND_MS + 200 || turns.some(({ at }) => at > now - BEHIND_MS - 20 && at <= now)) return;
      const time = now - BEHIND_MS;
      const next = looks.findIndex(({ at }) => at > time);
      if (next < 1 || looks[next].at > now) return;
      const [a, b] = [looks[next - 1], looks[next]];
      const from = Math.max(a.at, b.at - BEHIND_MS);
      const at = partWay(a.look, b.look, Math.max(0, (time - from) / (b.at - from)));
      const off = worst(drawn(), expected(turns.at(-1)!.after, hold, at, zero));
      expect(off, `at ${now - start} ms`).toBeLessThan(0.03);
      if (worst(drawn(), expected(turns.at(-1)!.after, hold)) > 0.3) turned++;
      checked++;
    };
    for (const event of capture.events) {
      const due = event.hostReceivedMs;
      while (nextCheck < due) {
        // Up to the next frame, so that what is drawn is about now.
        act(() => vi.advanceTimersByTime(nextCheck - performance.now()));
        act(() => vi.advanceTimersToNextFrame());
        if (performance.now() < due) check();
        nextCheck += 350;
      }
      if (due > performance.now()) act(() => vi.advanceTimersByTime(due - performance.now()));
      if (event.type === "gyro") {
        act(() => lab.set({ gyro: event, log: { ...lab.getState().log, gyro: [...lab.getState().log.gyro.slice(-99), event] } }));
        zero ??= event.quaternion;
      }
      if (event.type === "move") {
        state = applyMove(state, event.move);
        turns.push({ at: performance.now(), after: toFacelets(state) });
        act(() => lab.set({ cube: withState(toFacelets(state)).cube }));
      }
      if (resetAfter > 0 && zeroAt === 0 && due - start > resetAfter) {
        tap("Reset");
        zeroAt = performance.now();
        zero = looks.filter(({ at }) => at <= zeroAt).at(-1)!.look;
        act(() => vi.advanceTimersToNextFrame());
        expect(worst(drawn(), expected(turns.at(-1)!.after, hold)) < CLOSE || turns.at(-1)!.at > zeroAt - BEHIND_MS).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(turned).toBeGreaterThan(2);
  }, 30_000);

  test("Reset gives the hold exactly, at the next frame, from any position and in any hold", () => {
    const { lab, holding } = show();
    HOLDS.forEach((hold, i) => {
      act(() => holding.choose(hold));
      send(lab, about(1, 2, 3, 40));
      pass(90);
      send(lab, about(i - 10, 5 - i, 3, 15 * i + 10));
      pass(i % 2 === 0 ? 60 : 300);
      expect(worst(drawn(), expected(SCRAMBLED, hold))).toBeGreaterThan(0.1);
      tap("Reset");
      act(() => vi.advanceTimersToNextFrame());
      expect(worst(drawn(), expected(SCRAMBLED, hold))).toBeLessThan(CLOSE);
      pass(500);
      expect(worst(drawn(), expected(SCRAMBLED, hold))).toBeLessThan(CLOSE);
    });
  });

  test("the second sample of a pair is the older one, and is not used", () => {
    const { lab } = show();
    send(lab, about(0, 0, 1, 0));
    pass(90);
    send(lab, about(0, 0, 1, 50), about(0, 0, 1, 20));
    pass(300);
    expect(worst(drawn(), expected(SCRAMBLED, HIS, partWay(about(0, 0, 1, 50), about(0, 0, 1, 50), 0), about(0, 0, 1, 0)))).toBeLessThan(CLOSE);
  });

  test("dragged before the gyro starts, also with a finger still on it: then it follows as if it never was", () => {
    const { lab } = show();
    drag(150, -40);
    fireEvent.pointerDown(stage(), { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(stage(), { clientX: 160, clientY: 100, pointerId: 1 });
    pass(20);
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeGreaterThan(1);
    const zero = about(1, 2, 0, 30);
    send(lab, zero);
    pass(20);
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeLessThan(CLOSE);
    fireEvent.pointerMove(stage(), { clientX: 220, clientY: 60, pointerId: 1 });
    pass(70);
    send(lab, about(0, 0, 1, 40));
    pass(300);
    expect(worst(drawn(), afterLook(SCRAMBLED, about(0, 0, 1, 40), zero))).toBeLessThan(CLOSE);
  });

  test("dragged after the connection was lost: gone when the gyro is back", () => {
    const { lab } = show();
    send(lab, about(0, 1, 0, 0));
    pass(300);
    act(() => lab.set({ gyro: null }));
    drag(150, -40);
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeGreaterThan(1);
    send(lab, about(1, 1, 0, 130));
    pass(300);
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeLessThan(CLOSE);
  });

  test("with following switched off, samples leave a drag alone, and switching it on ends it", () => {
    const { lab } = show();
    send(lab, about(0, 1, 0, 0));
    tap("Follow my hands");
    drag(150, -40);
    const there = drawn();
    send(lab, about(0, 1, 0, 60));
    pass(300);
    expect(drawn()).toEqual(there);
    tap("Follow my hands");
    pass(300);
    expect(worst(drawn(), afterLook(SCRAMBLED, about(0, 1, 0, 60), about(0, 1, 0, 0)))).toBeLessThan(CLOSE);
  });

  test("the page scrolls under a finger on the cube while it follows, and the cube can be dragged otherwise", () => {
    const { lab } = show();
    // The styles go by this attribute.
    const follows = () => stage().hasAttribute("data-follows");
    expect(follows()).toBe(false);
    send(lab, about(0, 1, 0, 0));
    pass(20);
    expect(follows()).toBe(true);
    tap("Follow my hands");
    expect(follows()).toBe(false);
    tap("Follow my hands");
    expect(follows()).toBe(true);
    act(() => lab.set({ gyro: null }));
    expect(follows()).toBe(false);
  });

  test("an orientation chosen while the flat picture is shown counts from that moment", () => {
    const { lab, holding } = show();
    const [first, chosenAt, later] = [about(0, 0, 1, 0), about(0, 0, 1, 30), about(1, 0, 1, 90)];
    send(lab, first);
    pass(90);
    send(lab, chosenAt);
    tap("Flat picture");
    const other: Hold = { top: "R", front: "B" };
    act(() => holding.choose(other));
    pass(90);
    send(lab, later);
    pass(300);
    tap("3D cube");
    expect(worst(drawn(), afterLook(SCRAMBLED, later, chosenAt, other))).toBeLessThan(CLOSE);
  });

  test("without a gyro there is nothing to follow, and nothing is said about it", () => {
    show();
    expect(screen.queryByRole("button", { name: "Follow my hands" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reset" })).toBeTruthy();
    expect(caption()).not.toContain("approximate");
    expect(vi.getTimerCount()).toBe(0);
  });

  test("when the gyro stops, the cube stays as it was and the words say so. Then it goes on from there", () => {
    const { lab } = show();
    send(lab, about(0, 0, 1, 0));
    pass(90);
    send(lab, about(0, 0, 1, 70));
    expect(caption()).toContain("approximate");
    pass(300);
    const there = drawn();
    pass(5000);
    expect(drawn()).toEqual(there);
    expect(caption()).toContain("The gyro has stopped");
    // Nothing is left to do, so nothing is drawn.
    expect(vi.getTimerCount()).toBe(0);
    send(lab, about(0, 0, 1, 80));
    expect(caption()).toContain("approximate");
    pass(300);
    expect(worst(drawn(), expected(SCRAMBLED, HIS, partWay(about(0, 0, 1, 80), about(0, 0, 1, 80), 0), about(0, 0, 1, 0)))).toBeLessThan(CLOSE);
  });

  test("after a gap of a second it moves on without a jump, and is right again after the usual delay", () => {
    const { lab } = show();
    send(lab, about(0, 1, 0, 0));
    pass(1000);
    let last = drawn();
    send(lab, about(0, 1, 0, 80));
    for (let i = 0; i < 9; i++) {
      const next = drawn();
      // 80 degrees in 125 ms is about 11 degrees a frame, and a corner is 2.6 from the middle.
      expect(Math.max(...next.map((each, k) => Math.hypot(...each.at.map((v, j) => v - last[k].at[j]))))).toBeLessThan(0.6);
      last = next;
      pass(16);
    }
    expect(worst(drawn(), expected(SCRAMBLED, HIS, partWay(about(0, 1, 0, 80), about(0, 1, 0, 80), 0), about(0, 1, 0, 0)))).toBeLessThan(CLOSE);
  });

  test("after a lost connection it stands in the hold, and what the gyro says next counts as the hold", () => {
    const { lab } = show();
    send(lab, about(0, 1, 0, 0));
    pass(90);
    send(lab, about(0, 1, 0, 80));
    pass(300);
    act(() => lab.set({ gyro: null, connection: scenarios["lost-connection"].connection }));
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeLessThan(CLOSE);
    expect(screen.queryByRole("button", { name: "Follow my hands" })).toBeNull();
    pass(3000);
    act(() => lab.set({ connection: scenarios.connected.connection }));
    send(lab, about(1, 1, 0, 130));
    pass(300);
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeLessThan(CLOSE);
  });

  test("in a replay the old times do not matter, only when the samples arrive", () => {
    const { lab } = show({ ...withState(SCRAMBLED), connection: { ...scenarios["replay-playing"].connection } });
    const old = (look: Look, hostReceivedMs: number) => {
      const gyro = { ...sample(look), hostReceivedMs };
      act(() => lab.set({ gyro, log: { ...lab.getState().log, gyro: [...lab.getState().log.gyro, gyro] } }));
    };
    // Such times can even look like half a second ago.
    pass(9000);
    old(about(0, 0, 1, 0), 8000);
    pass(45);
    old(about(0, 0, 1, 60), 8545);
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeLessThan(CLOSE);
    pass(BEHIND_MS + 20);
    expect(worst(drawn(), expected(SCRAMBLED, HIS, partWay(about(0, 0, 1, 60), about(0, 0, 1, 60), 0), about(0, 0, 1, 0)))).toBeLessThan(CLOSE);
  });

  test("a sample that makes no sense is left out", () => {
    const { lab } = show();
    send(lab, about(0, 0, 1, 0));
    pass(90);
    send(lab, { x: 0, y: 0, z: 0, w: 0 });
    pass(90);
    send(lab, { x: NaN, y: 0, z: 0, w: 1 });
    pass(300);
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeLessThan(CLOSE);
  });

  test("following can be switched off, then it stands in the hold and can be dragged. The choice is remembered", () => {
    const { lab } = show();
    send(lab, about(0, 1, 0, 0));
    pass(90);
    send(lab, about(0, 1, 0, 80));
    pass(300);
    const button = () => screen.getByRole("button", { name: "Follow my hands" });
    expect(button().getAttribute("aria-pressed")).toBe("true");
    const stage = document.querySelector(".cube-3d-stage")!;
    const there = drawn();
    fireEvent.pointerDown(stage, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(stage, { clientX: 90, clientY: 0, pointerId: 1 });
    expect(drawn()).toEqual(there);
    tap("Follow my hands");
    expect(button().getAttribute("aria-pressed")).toBe("false");
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeLessThan(CLOSE);
    expect(caption()).toContain("To compare, use this orientation");
    fireEvent.pointerDown(stage, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(stage, { clientX: 90, clientY: 0, pointerId: 1 });
    pass(20);
    expect(worst(drawn(), expected(SCRAMBLED, HIS))).toBeGreaterThan(0.3);
    expect(JSON.parse(localStorage.getItem(LOOK_KEY)!)).toEqual({ view: "3d", follow: false });
  });

  test("nothing is rendered again for a sample, only when the gyro starts or stops", () => {
    const rendered = vi.fn();
    const lab = createFakeLab(withState(SCRAMBLED));
    render(<Profiler id="lab" onRender={rendered}><Lab lab={lab} holding={createFakeHold(HIS)} /></Profiler>);
    send(lab, about(0, 1, 0, 0));
    rendered.mockClear();
    for (let i = 1; i <= 50; i++) {
      send(lab, about(0, 1, 0, i * 7), about(0, 1, 0, i * 7 - 1));
      pass(90);
    }
    expect(rendered).not.toHaveBeenCalled();
    // The numbers are up to date all the same.
    expect(screen.getByTestId("gyro").textContent).toContain(lab.getState().gyro!.quaternion.w.toFixed(2));
    pass(1500);
    expect(rendered).toHaveBeenCalled();
  });

  test("the gyro changes nothing but the picture and the numbers", () => {
    const { lab, holding } = show(scenarios.recording);
    const before = { ...lab.getState(), gyro: null, log: null };
    for (let i = 0; i < 20; i++) {
      send(lab, about(1, i, 0, i * 9));
      pass(90);
    }
    tap("Reset");
    pass(300);
    expect({ ...lab.getState(), gyro: null, log: null }).toEqual(before);
    expect(lab.calls).toEqual([]);
    expect(holding.chosen).toEqual([]);
  });
});

describe("the two pictures", () => {
  test("the flat one is a tap away, the choice is remembered, and the cube is still where it was", () => {
    const { lab } = show();
    send(lab, about(0, 1, 0, 0));
    pass(90);
    send(lab, about(0, 1, 0, 80));
    pass(300);
    const there = drawn();
    tap("Flat picture");
    expect(document.querySelectorAll(".cube-picture > span")).toHaveLength(54);
    expect(document.querySelector(".cube-3d")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
    expect(caption()).not.toContain("approximate");
    pass(300);
    tap("3D cube");
    expect(drawn()).toEqual(there);
    tap("Flat picture");
    cleanup();
    show();
    expect(document.querySelector(".cube-picture")).toBeTruthy();
  });

  test.each(["{", "null", '{"view":5,"follow":"x"}', "[]"])("a damaged choice (%s) gives the usual one", (saved) => {
    localStorage.setItem(LOOK_KEY, saved);
    show(emptyState);
    expect(document.querySelector(".cube-3d")).toBeTruthy();
  });

  test("it works in a browser that saves nothing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("synthetic"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("synthetic"); });
    show();
    tap("Flat picture");
    expect(document.querySelector(".cube-picture")).toBeTruthy();
  });
});
