// SYNTHETIC: everything here is made up. The algorithms are the well-known A-perms and
// U-perms, whose cycles are listed in tests/algs-pairs.test.ts.
import { IDBFactory } from "fake-indexeddb";
import { toFaceTurns } from "../src/algs/faceTurns";
import { DEFAULT_SCHEME, readLettering, type Lettering } from "../src/algs/lettering";
import { checkSheet, type SheetReport } from "../src/algs/sheet";
import { SOLVED_FACELETS } from "../src/cube/facelets";
import type { KPuzzle } from "../src/cube/state";
import type { NewAlgorithm } from "../src/storage/algorithms";
import { openDatabase, type OpenOptions } from "../src/storage/database";
import { DEFAULT_SETTINGS, readSettings, saveSettings } from "../src/storage/settings";
import type { Attempt, SavedSolve, Session } from "../src/storage/types";
import { read } from "./algs-helpers";

export const Aa = "x R' U R' D2 R U' R' D2 R2 x'";
export const Ab = "x R2 D2 R U R' D2 R U' R x'";
/** Does the same as Aa, but leaves the whole cube turned. */
export const AA_TURNED = "x R' U R' D2 R U' R' D2 R2";
/** Another way to write the same moves as Aa. */
export const AA_BRACKET = "x (R' U R') D2 (R U' R') D2 R2 x'";
export const AB = "UFR>UBL>UBR";
export const BA = "UFR>UBR>UBL";

/** Gives this test an empty storage area of its own. */
export function freshBrowser(): void {
  globalThis.indexedDB = new IDBFactory();
}

export const open = (name = "test", options: OpenOptions = {}) => openDatabase({ name, ...options });

/** As if he had answered both questions of a first visit with the default. */
export async function answerQuestions(db: IDBDatabase): Promise<void> {
  const { hold, lettering } = DEFAULT_SETTINGS;
  await saveSettings(db, { hold, lettering }, (await readSettings(db)).settings);
}

export const typed = (name: string, text: string): NewAlgorithm => ({ source: "typed", case: name, text });

export function fromCube(name: string, alg: string, text: string | null = null): NewAlgorithm {
  const hold = { top: "D", front: "F" } as const;
  const faceTurns = toFaceTurns(read(alg), hold).moves.flat();
  return { source: "cube", case: name, text, faceTurns, turnMs: faceTurns.map((_, i) => (i === 1 ? null : i * 95.5)), turnTiming: "device", hold };
}

export const newSession = (): Omit<Session, "id" | "endedAt"> => ({
  mode: "3-style",
  cube: "simulated",
  startedAt: "2026-01-31T09:30:00.000Z",
  appVersion: "0.0.1",
  appCommit: null,
  settings: DEFAULT_SETTINGS,
  trainer: {
    restMs: 150, judgeMs: 500, judgeRepeatedMs: 1500, timeLimitMs: null, lateMovesMs: 2000, confirmMs: 1500, clockToleranceMs: 250,
    avoidRecent: 3, missedAfter: 4, besideInverse: false,
  },
  caseCount: 54,
});

export const newAttempt = (sessionId: string): Omit<Attempt, "id"> => ({
  sessionId,
  number: 1,
  case: AB,
  algorithmId: null,
  promptedAt: "2026-01-31T09:30:05.000Z",
  endedAt: "2026-01-31T09:30:06.052Z",
  outcome: "correct",
  invalidReason: null,
  recovered: false,
  recoveredFrom: null,
  hinted: false,
  recallMs: 812.5,
  recallTiming: "host",
  executionMs: 240,
  done: AB,
  leadIn: [],
  moves: ["R", "U'", "L", "L"],
  moveMs: [0, null, 180, 240],
  moveTiming: "device",
  startFacelets: SOLVED_FACELETS,
});

/** Only its shape is right: the turns and states do not belong together. */
export const newSolve = (): Omit<SavedSolve, "id"> => ({
  cube: "simulated",
  startedAt: "2026-01-31T10:00:00.000Z",
  appVersion: "0.0.1",
  appCommit: null,
  kind: "corners",
  scramble: ["R2", "U'"],
  scrambleStart: SOLVED_FACELETS,
  startFacelets: SOLVED_FACELETS,
  outcome: "given-up",
  memoMs: 14620.5,
  memoTiming: "host",
  solveMs: 240,
  moves: ["R", "U'", "L"],
  moveMs: [0, null, 240],
  moveTiming: "device",
  settings: DEFAULT_SETTINGS,
});

export function defaultLettering(): Lettering {
  const result = readLettering(DEFAULT_SCHEME);
  if (!result.ok) throw new Error("bad scheme");
  return result.lettering;
}

/** A sheet for UBL, UBR and UFL. Cells are [first][second] algorithms by row and column. */
export function sheet(cube: KPuzzle, body: string[][]): SheetReport {
  const names = ["UBL", "UBR", "UFL"];
  const rows = [["UFR>x>y", ...names], ...names.map((name, i) => [name, ...(body[i] ?? [])])];
  const csv = rows.map((row) => row.map((cell) => `"${cell}"`).join(",")).join("\n");
  const result = checkSheet(cube, csv, { buffer: "UFR", lettering: defaultLettering() });
  if (!result.ok) throw new Error(result.message);
  return result.report;
}
