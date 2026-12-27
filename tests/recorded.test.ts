// The owner's real cube: a short recording that he approved for this public repo. See docs/SPEC.md, "Data".
import { expect, test } from "vitest";
import { DEFAULT_SCHEME, pairLetters, readLettering } from "../src/algs/lettering";
import { captureState } from "../src/capture/recorder";
import { readCapture } from "../src/capture/file";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import { loadCube } from "../src/cube/state";
import { movesBetween, startTracking, track, type Tracking } from "../src/device/tracker";
import { reviewTake } from "../src/learn/review";
import { createTaking, step, viewOf, type TakingInput } from "../src/learn/taking";
import text from "./fixtures/recorded/2026-12-27-simple.json?raw";

const cube = await loadCube();
const read = readCapture(text);
if (!read.ok) throw new Error(read.problems.join(" "));
const { capture } = read;

test("it holds no address, device name or hardware name", () => {
  expect(text).not.toMatch(/([0-9a-f]{2}[:\-_ ]){3,}[0-9a-f]{2}/i);
  expect(text).not.toMatch(/"[0-9a-f]{12}"/i);
  expect(text.match(/\bgan[^"]*/gi)).toEqual(["gan-gen4"]);
  expect(text).not.toMatch(/"[^"]*(name|address|mac)[^"]*":/i);
  // The reader drops unknown fields, so nothing may be missing after it.
  expect(JSON.parse(JSON.stringify(capture))).toEqual(JSON.parse(text));
});

test("the tracker stays in sync, and the list of turns is complete", () => {
  let tracking = startTracking(cube, capture);
  /** From the first state that the cube itself sent, before any turn. */
  let start: Tracking | null = null;
  let turns = 0;
  for (const event of capture.events) {
    tracking = track(tracking, event);
    if (event.type === "move") turns++;
    expect(tracking).toMatchObject({ status: "synced", discontinuities: 0 });
    if (event.type !== "facelets") continue;
    expect(tracking.snapshotMatched).toBe(true);
    start ??= tracking;
  }
  const all = movesBetween(start!, tracking);
  expect([turns, all.status, all.status === "complete" && all.moves.length]).toEqual([110, "complete", 110]);
  expect(captureState(tracking)).toEqual(capture.endState);
  expect([capture.startState?.facelets, capture.endState?.facelets]).toEqual([SOLVED_FACELETS, SOLVED_FACELETS]);
});

test.each([[27, 34, "UA"], [35, 42, "AU"]])("turns %i to %i are taken down as the edge pair %s", (first, last, letters) => {
  let tracking = startTracking(cube, capture);
  let taking = createTaking({ tracking, connected: true });
  const input = (next: TakingInput) => {
    const result = step(taking, next);
    taking = result.taking;
    // The states in the recording answer the requests.
    for (const _ of result.outputs) taking = step(taking, { type: "request-sent", nowMs: next.nowMs }).taking;
  };
  let turns = 0;
  for (const event of capture.events) {
    const nowMs = event.hostReceivedMs;
    tracking = track(tracking, event);
    input({ type: "cube", nowMs, event, tracking });
    if (event.type !== "move") continue;
    turns++;
    if (turns === first - 1) input({ type: "start", nowMs, hold: { top: "U", front: "F" }, openRequests: 0 });
    if (turns === first) expect(viewOf(taking).phase).toBe("doing");
    if (turns === last) input({ type: "done", nowMs });
  }
  const { take } = viewOf(taking);
  const recorded = capture.events.flatMap((event) => (event.type === "move" ? [event.move] : []));
  expect(take!.moves.map(({ move }) => move)).toEqual(recorded.slice(first - 1, last));

  const { offer } = reviewTake(cube, take!, { edgeBuffer: "UF", cornerBuffer: "UFR" }, []);
  const lettering = readLettering(DEFAULT_SCHEME);
  expect(offer?.pair.buffer).toBe("UF");
  expect(lettering.ok && pairLetters(lettering.lettering, offer!.pair)).toBe(letters);
});
