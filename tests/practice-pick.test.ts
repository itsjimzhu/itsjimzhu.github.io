// Which pairs are chosen, and which times count. All made up.
import { describe, expect, test } from "vitest";
import { candidatesFor, executionOf, middle, pastOf, pick, recallOf, type Candidate, type Past } from "../src/app/practice/pick";
import type { Choice } from "../src/app/practiceTypes";
import type { Algorithm, Attempt, Session } from "../src/storage/types";
import { inverseCase } from "../src/training/cases";
import { defaultLettering, newAttempt, newSession } from "./storage-helpers";

const algorithm = (name: string, more: Partial<Algorithm> = {}): Algorithm => ({
  id: name, case: name, text: "R", source: "typed", faceTurns: null, turnMs: null, turnTiming: null, hold: null, isMain: true, createdAt: "2026-01-01T00:00:00.000Z", ...more,
});
const NAMES = ["UFR>UBL>UBR", "UFR>UBL>UFL", "UFR>UBR>UBL", "UFR>UBR>UFL", "UFR>UFL>UBL"];
const all = candidatesFor("UFR", defaultLettering(), NAMES.map((name) => algorithm(name)));
const choice = (more: Partial<Choice> = {}): Choice => ({
  kind: "corner", which: "all", letters: { corner: [], edge: [] }, picked: { corner: [], edge: [] }, size: null, minutes: 10, ...more,
});
const letters = (chosen: readonly Candidate[]) => chosen.map((each) => each.letters);
const past = (more: Partial<Past> = {}): Past => ({ everRight: true, lastAt: "2026-02-01T00:00:00.000Z", misses: 0, timeMs: 2000, ...more });

test("candidates are this buffer's pairs, sorted by letters, with the main algorithm or the oldest", () => {
  expect(letters(all)).toEqual(["AB", "AD", "BA", "BD", "DA"]);
  const [name] = NAMES;
  const [found] = candidatesFor("UFR", defaultLettering(), [
    algorithm(name, { id: "new", isMain: false, createdAt: "2026-03-01T00:00:00.000Z" }),
    algorithm(name, { id: "old", isMain: false }),
    algorithm("UBL>UFR>UBR"),
    algorithm("UF>UB>UR"),
  ]);
  expect(found.algorithm.id).toBe("old");
});

describe("picking", () => {
  test("those never got right come first and stay, then those done longest ago", () => {
    const known = new Map([
      [NAMES[0], past({ lastAt: "2026-03-01T00:00:00.000Z" })],
      [NAMES[1], past({ lastAt: "2026-02-01T00:00:00.000Z" })],
      [NAMES[2], past({ everRight: false, misses: 2 })],
    ]);
    const { chosen, matching } = pick(all, known, choice({ size: 10 }), false);
    expect([letters(chosen), matching]).toEqual([["BA", "BD", "DA", "AD", "AB"], 5]);
  });

  test("the limit counts pairs, but never leaves an inverse out, and picked ones are not limited", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...all[0], case: `synthetic ${i}`, letters: String(i) }));
    expect(pick(many, new Map(), choice({ size: 10 }), false).chosen).toHaveLength(10);
    expect(pick(many, new Map(), choice(), false).chosen).toHaveLength(30);
    expect(pick(many, new Map(), choice({ which: "picked", size: 10, picked: { corner: many.map((c) => c.case), edge: [] } }), false).chosen).toHaveLength(30);
    const slow = new Map(many.map((c, i) => [c.case, past({ timeMs: i })]));
    expect(pick(many, slow, choice({ which: "slowest" }), false).chosen.map((c) => c.letters)).toEqual(Array.from({ length: 20 }, (_, i) => String(29 - i)));
    const paired = pick(all, new Map(), choice(), true).chosen;
    expect(paired).toHaveLength(5);
    expect(paired[1].case).toBe(inverseCase(paired[0].case));
  });

  test("missed ones, most missed first", () => {
    const known = new Map([[NAMES[0], past({ misses: 1 })], [NAMES[3], past({ misses: 3 })], [NAMES[4], past()]]);
    expect(letters(pick(all, known, choice({ which: "missed" }), false).chosen)).toEqual(["BD", "AB"]);
  });
});

describe("what happened before", () => {
  const session = (id: string, more: Partial<Session> = {}): Session => ({ ...newSession(), id, endedAt: null, cube: "bluetooth", ...more });
  const attempt = (more: Partial<Attempt> = {}): Attempt => ({ ...newAttempt("real"), id: "", recallMs: 500, executionMs: 1500, ...more });

  test("only clean ones with a real recall give a time, and only the last few say if it is missed", () => {
    const sessions = [session("real"), session("one", { caseCount: 1 }), session("made up", { cube: "simulated" })];
    const of = (...attempts: Attempt[]) => pastOf(sessions, attempts).get(NAMES[0]);
    expect(of(attempt())).toMatchObject({ everRight: true, misses: 0, timeMs: 2000 });
    expect(of(attempt({ sessionId: "one" }))).toMatchObject({ everRight: true, timeMs: null });
    expect(of(attempt({ sessionId: "made up" }), attempt({ sessionId: "gone" }), attempt({ outcome: "invalid" }))).toBeUndefined();
    expect(of(attempt({ hinted: true }))).toMatchObject({ everRight: false, misses: 1, timeMs: null });
    expect(of(attempt({ outcome: "skipped" }), attempt(), attempt(), attempt())).toMatchObject({ misses: 0 });
    expect(of(attempt(), attempt({ outcome: "timeout" }))).toMatchObject({ everRight: true, misses: 1 });
  });

  test("times that mean something else are left out", () => {
    expect([recallOf(attempt()), executionOf(attempt())]).toEqual([500, 1500]);
    expect(recallOf(attempt({ leadIn: ["R"] }))).toBeNull();
    expect(recallOf(attempt({ recallTiming: "uncertain" }))).toBeNull();
    expect(executionOf(attempt({ moveTiming: "uncertain" }))).toBeNull();
    for (const more of [{ recovered: true }, { hinted: true }, { outcome: "incorrect" }] as const) {
      expect([recallOf(attempt(more)), executionOf(attempt(more))]).toEqual([null, null]);
    }
  });

  test("the middle", () => {
    expect([middle([]), middle([null]), middle([3, null, 1]), middle([5, 1, 3])]).toEqual([null, null, 2, 3]);
  });
});
