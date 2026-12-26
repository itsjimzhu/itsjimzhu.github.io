// All times are made up.
import { describe, expect, test } from "vitest";
import type { MoveEvent } from "../src/device/types";
import { timeMoves, timeRecall } from "../src/training/timing";

function moves(...times: { device?: number | null; host?: number | null }[]): MoveEvent[] {
  return times.map(({ device = null, host = null }, seq) => ({
    type: "move", move: "R", seq, hostReceivedMs: 9999, deviceMs: device, hostMoveMs: host, deviceSerial: seq,
  }));
}
const TOLERANCE = 250;

describe("execution", () => {
  test("uses the cube's clock when it can", () => {
    const timed = timeMoves(moves({ device: 5000, host: 100 }, { device: 5100, host: 210 }, { device: 5300, host: 390 }), TOLERANCE);
    expect(timed).toEqual({ moveMs: [0, 100, 300], moveTiming: "device", spanMs: 300 });
  });

  test("uses the host's clock if the cube's is missing at either end, and never both", () => {
    const start = timeMoves(moves({ host: 100 }, { device: 5100, host: 210 }, { device: 5300, host: 390 }), TOLERANCE);
    expect(start).toEqual({ moveMs: [0, 110, 290], moveTiming: "host", spanMs: 290 });
    const end = timeMoves(moves({ device: 5000, host: 100 }, { host: 210 }), TOLERANCE);
    expect(end).toEqual({ moveMs: [0, 110], moveTiming: "host", spanMs: 110 });
  });

  test("is null if neither clock has both ends", () => {
    const timed = timeMoves(moves({ device: 5000 }, { device: 5100, host: 200 }, { host: 300 }), TOLERANCE);
    expect(timed).toEqual({ moveMs: [0, 100, null], moveTiming: "uncertain", spanMs: null });
    expect(timeMoves(moves({}, {}), TOLERANCE)).toEqual({ moveMs: [null, null], moveTiming: null, spanMs: null });
    expect(timeMoves([], TOLERANCE)).toEqual({ moveMs: [], moveTiming: null, spanMs: null });
  });

  test("counts from the first turn that has a time", () => {
    const late = timeMoves(moves({}, { device: 5100, host: 200 }, { device: 5300, host: 400 }), TOLERANCE);
    expect(late).toEqual({ moveMs: [null, 0, 200], moveTiming: "uncertain", spanMs: null });
  });

  test("one turn takes no time", () => {
    expect(timeMoves(moves({ device: 7, host: 7 }), TOLERANCE)).toMatchObject({ spanMs: 0, moveTiming: "device" });
  });

  test("is uncertain if a turn was recovered later, or has no time on that clock", () => {
    const recovered = timeMoves(moves({ device: 0, host: 0 }, { device: 50 }, { device: 100, host: 100 }), TOLERANCE);
    expect(recovered).toEqual({ moveMs: [0, 50, 100], moveTiming: "uncertain", spanMs: 100 });
    const gap = timeMoves(moves({ device: 0, host: 0 }, { host: 50 }, { device: 100, host: 100 }), TOLERANCE);
    expect(gap).toEqual({ moveMs: [0, null, 100], moveTiming: "uncertain", spanMs: 100 });
  });

  test("is uncertain if the clocks disagree by more than the tolerance", () => {
    const by = (ms: number) => timeMoves(moves({ device: 0, host: 0 }, { device: 1000, host: 1000 + ms }), TOLERANCE);
    expect(by(250)).toMatchObject({ moveTiming: "device", spanMs: 1000 });
    expect(by(251)).toMatchObject({ moveTiming: "uncertain", spanMs: 1000 });
    expect(by(-251)).toMatchObject({ moveTiming: "uncertain", spanMs: 1000 });
  });

  test("is uncertain if the clock goes back part-way, and null if it does overall", () => {
    const part = timeMoves(moves({ device: 0, host: 0 }, { device: 90, host: 50 }, { device: 80, host: 100 }), TOLERANCE);
    expect(part).toEqual({ moveMs: [0, 90, 80], moveTiming: "uncertain", spanMs: 80 });
    expect(timeMoves(moves({ device: 50, host: 0 }, { device: 0, host: 10 }), TOLERANCE)).toMatchObject({ moveTiming: "uncertain", spanMs: null });
  });
});

describe("recall", () => {
  test("is on the host's clock, from the prompt to the first turn", () => {
    expect(timeRecall(1000, { hostMoveMs: 2500, processedMs: 2510 }, TOLERANCE)).toEqual({ recallMs: 1500, recallTiming: "host" });
  });

  test("is null if the turn has no live time, or came before the prompt", () => {
    const none = { recallMs: null, recallTiming: null };
    expect(timeRecall(1000, null, TOLERANCE)).toEqual(none);
    expect(timeRecall(1000, { hostMoveMs: null, processedMs: 2000 }, TOLERANCE)).toEqual(none);
    expect(timeRecall(1000, { hostMoveMs: 999, processedMs: 2000 }, TOLERANCE)).toEqual(none);
  });

  test("is uncertain if the app got to the turn late", () => {
    expect(timeRecall(1000, { hostMoveMs: 2000, processedMs: 2251 }, TOLERANCE)).toEqual({ recallMs: 1000, recallTiming: "uncertain" });
  });
});
