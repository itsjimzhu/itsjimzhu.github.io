// The recording here is synthetic.
import { expect, test } from "vitest";
import { readCapture, writeCapture } from "../src/capture/file";
import { CaptureReplay } from "../src/capture/replay";
import { FakeClock } from "./fake-clock";
import { record } from "./synthetic-captures";

test("20 minutes with gyro at 50 samples a second records, saves, loads and replays", async () => {
  const details = { label: "Synthetic: 20 minutes", expectedAlgorithm: null, notes: null };
  const capture = await record(details, { gyro: { intervalMs: 20 } }, ({ turns }) => {
    turns(Array(600).fill("R U R' U'").join(" "), 500);
  });
  const count = capture.events.length;
  expect(count).toBeGreaterThan(62_000);

  const { text, problems } = writeCapture(capture);
  expect(problems).toEqual([]);
  expect(text.length).toBeLessThan(20_000_000);
  const result = readCapture(text);
  if (!result.ok) throw new Error(result.problems.join());
  // Comparing text is much faster than a deep comparison of this many events.
  expect(writeCapture(result.capture).text === text).toBe(true);

  const clock = new FakeClock();
  const device = new CaptureReplay(result.capture, clock);
  let next = 0;
  let inOrder = true;
  device.subscribe((event) => {
    inOrder &&= event === result.capture.events[next];
    next += 1;
  });
  await device.connect();
  device.setSpeed(10);
  device.play();
  clock.advance(device.playback.durationMs / 10);
  expect(device.playback.status).toBe("finished");
  expect({ next, inOrder }).toEqual({ next: count, inOrder: true });
}, 60_000);
