/**
 * Checks records before they are saved, exported or imported. Each function takes
 * anything, and returns a new object built from the known fields in a fixed order, or
 * throws `Invalid`. A field that is not known is refused, not dropped.
 */
import { algEffect } from "../algs/effect";
import { isHold, type Hold } from "../algs/hold";
import { DEFAULT_SCHEME, readLettering } from "../algs/lettering";
import { parseAlg } from "../algs/notation";
import { namePair, pairBetween, type Pair } from "../algs/pairs";
import { findSticker, stickerName, type PieceKind } from "../algs/stickers";
import { readPieces } from "../cube/facelets";
import { FACES, isOuterMove, isQuarterTurn, type QuarterTurn } from "../cube/moves";
import { applyMoves, solvedState, type KPuzzle } from "../cube/state";
import { caseOf, pairOf } from "./cases";
import {
  ALGORITHM_SOURCES,
  INVALID_REASONS,
  MAX_MS,
  OUTCOMES,
  SESSION_CUBES,
  SESSION_MODES,
  SETTING_NAMES,
  SOLVE_KINDS,
  SOLVE_OUTCOMES,
  TIMINGS,
  type Algorithm,
  type Attempt,
  type Result,
  type SavedSolve,
  type Session,
  type SettingName,
  type Settings,
  type Timing,
  type TrainerSettings,
} from "./types";
import { trainerProblem } from "./trainer";

export { MAX_MS };

/** The message is plain English and says where the problem is. */
export class Invalid extends Error {}

function fail(where: string, problem: string): never {
  throw new Invalid(`${where} ${problem}.`);
}

/** Turns `Invalid` into a result. Any other error is a bug and is thrown on. */
export function resultOf<T>(read: () => T): Result<T> {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    if (!(error instanceof Invalid)) throw error;
    return { ok: false, message: error.message };
  }
}

/** For values built here: their fields have a fixed order, so their JSON can be compared. */
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The object, if it has exactly these fields. */
export function fields<K extends string>(value: unknown, where: string, names: readonly K[]): Record<K, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(where, "is not an object");
  const missing = names.find((name) => !Object.hasOwn(value, name));
  if (missing) fail(where, `has no "${missing}"`);
  const extra = Object.keys(value).find((name) => !(names as readonly string[]).includes(name));
  if (extra !== undefined) fail(where, `has a field this app does not know: ${JSON.stringify(extra.slice(0, 30))}`);
  return value as Record<K, unknown>;
}

export function list(value: unknown, where: string): unknown[] {
  return Array.isArray(value) ? value : fail(where, "is not a list");
}

function text(value: unknown, where: string): string {
  return typeof value === "string" ? value : fail(where, "is not text");
}

function flag(value: unknown, where: string): boolean {
  return typeof value === "boolean" ? value : fail(where, "is not true or false");
}

function oneOf<T extends string>(value: unknown, where: string, words: readonly T[]): T {
  return words.find((word) => word === value) ?? fail(where, `is not one of: ${words.join(", ")}`);
}

function matching(value: unknown, where: string, pattern: RegExp, what: string): string {
  const found = text(value, where);
  return pattern.test(found) ? found : fail(where, `is not ${what}`);
}

const orNull = <T>(value: unknown, read: (value: unknown) => T): T | null => (value === null ? null : read(value));

const id = (value: unknown, where: string) =>
  matching(value, where, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, "a random UUID");

function date(value: unknown, where: string): string {
  const found = matching(value, where, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, "a UTC date and time");
  const time = new Date(found);
  return !Number.isNaN(time.getTime()) && time.toISOString() === found ? found : fail(where, "is not a real date");
}

/** In one attempt or algorithm. That is over half an hour of turning without a pause. */
export const MAX_TURNS = 10_000;

/** Counted from 1. */
function count(value: unknown, where: string): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : fail(where, "is not a whole number above 0");
}

function ms(value: unknown, where: string, least = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(where, "is not a number");
  return value >= least && value <= MAX_MS ? value : fail(where, "is out of range");
}

function turns(value: unknown, where: string): QuarterTurn[] {
  const given = list(value, where);
  if (given.length > MAX_TURNS) fail(where, `has more than ${MAX_TURNS} turns`);
  return given.map((turn, i) =>
    typeof turn === "string" && isQuarterTurn(turn) ? turn : fail(`${where}[${i}]`, "is not a quarter turn"),
  );
}

/** Times measured from the first turn that has one. */
function turnTimes(value: unknown, where: string, count: number): (number | null)[] {
  const given = list(value, where);
  if (given.length !== count) fail(where, "does not have one entry for each turn");
  const times = given.map((time, i) => orNull(time, (t) => ms(t, `${where}[${i}]`, -MAX_MS)));
  if ((times.find((time) => time !== null) ?? 0) !== 0) fail(where, "does not start from 0");
  return times;
}

/** The index of a turn that is not the first. */
function laterTurn(value: unknown, where: string, count: number): number {
  const isOne = typeof value === "number" && Number.isInteger(value) && value >= 1 && value < count;
  return isOne ? value : fail(where, "is not the index of a turn after the first");
}

function timingOf(value: unknown, where: string, times: (number | null)[]): Timing | null {
  const timing = orNull(value, (word) => oneOf(word, where, TIMINGS));
  const timed = times.some((time) => time !== null);
  return timed === (timing !== null) ? timing : fail(where, timed ? "is missing" : "is given, but no turn has a time");
}

function pairIn(value: unknown, where: string): Pair {
  return pairOf(text(value, where)) ?? fail(where, 'is not a case such as "UFR>UBL>FDR"');
}

function possibleCube(value: unknown, where: string): string {
  const facelets = text(value, where);
  return readPieces(facelets).ok ? facelets : fail(where, "is not a possible cube");
}

const appVersion = (value: unknown, where: string) => matching(value, where, /^\d{1,4}\.\d{1,4}\.\d{1,4}$/, 'a version such as "0.0.1"');
/** Only the full 40 digits: 12 of them could be a MAC address. */
const appCommit = (value: unknown, where: string) => orNull(value, (found) => matching(found, where, /^[0-9a-f]{40}$/, "a full Git commit"));

function hold(value: unknown, where: string): Hold {
  const given = fields(value, where, ["top", "front"]);
  const found = { top: oneOf(given.top, `${where}.top`, FACES), front: oneOf(given.front, `${where}.front`, FACES) };
  return isHold(found) ? found : fail(where, "has the same or opposite faces on top and in front");
}

function buffer(kind: PieceKind, value: unknown, where: string): string {
  const found = findSticker(text(value, where));
  return found?.kind === kind ? stickerName(found) : fail(where, `is not the name of a sticker on ${kind === "edge" ? "an edge" : "a corner"}`);
}

function lettering(value: unknown, where: string): Settings["lettering"] {
  const given = fields(value, where, ["edge", "corner"]);
  const letters = (kind: PieceKind) => {
    const found = given[kind];
    if (typeof found !== "object" || found === null) fail(`${where}.${kind}`, "is not an object");
    return Object.fromEntries(Object.entries(found).map(([name, letter]) => [name, text(letter, `${where}.${kind}`)]));
  };
  const result = readLettering({ edge: letters("edge"), corner: letters("corner") });
  if (!result.ok) {
    const { kind, code } = result.problems[0];
    fail(`${where}.${kind}`, `does not give each sticker its own letter (${code})`);
  }
  // Always the same names in the order of the default scheme, so that equal schemes give equal files.
  const tidy = (kind: PieceKind) =>
    Object.fromEntries(Object.keys(DEFAULT_SCHEME[kind]).map((name) => [name, result.lettering.letterOf(name)]));
  return { edge: tidy("edge"), corner: tidy("corner") };
}

export const checkSetting: { [K in keyof Settings]: (value: unknown, where: string) => Settings[K] } = {
  edgeBuffer: (value, where) => buffer("edge", value, where),
  cornerBuffer: (value, where) => buffer("corner", value, where),
  lettering,
  hold,
};

export function checkSettings(value: unknown, where: string): Settings {
  const given = fields(value, where, SETTING_NAMES);
  return {
    edgeBuffer: checkSetting.edgeBuffer(given.edgeBuffer, `${where}.edgeBuffer`),
    cornerBuffer: checkSetting.cornerBuffer(given.cornerBuffer, `${where}.cornerBuffer`),
    lettering: checkSetting.lettering(given.lettering, `${where}.lettering`),
    hold: checkSetting.hold(given.hold, `${where}.hold`),
  };
}

function checkTrainer(value: unknown, where: string): TrainerSettings {
  const given = fields(value, where, [
    "restMs", "judgeMs", "judgeRepeatedMs", "timeLimitMs", "lateMovesMs", "confirmMs", "clockToleranceMs", "avoidRecent", "missedAfter", "besideInverse",
  ]);
  const number = (name: keyof typeof given) => {
    const found = given[name];
    return typeof found === "number" ? found : fail(`${where}.${name}`, "is not a number");
  };
  const found: TrainerSettings = {
    restMs: number("restMs"),
    judgeMs: number("judgeMs"),
    judgeRepeatedMs: number("judgeRepeatedMs"),
    timeLimitMs: given.timeLimitMs === null ? null : number("timeLimitMs"),
    lateMovesMs: number("lateMovesMs"),
    confirmMs: number("confirmMs"),
    clockToleranceMs: number("clockToleranceMs"),
    avoidRecent: number("avoidRecent"),
    missedAfter: number("missedAfter"),
    besideInverse: flag(given.besideInverse, `${where}.besideInverse`),
  };
  const problem = trainerProblem(found);
  return problem === null ? found : fail(where, `cannot be used: ${problem.replace(/\.$/, "")}`);
}

/** Each at most once, and always in the usual order, so that equal choices give equal files. */
export function checkSettingNames(value: unknown, where: string): SettingName[] {
  const given = list(value, where).map((name, i) => oneOf(name, `${where}[${i}]`, SETTING_NAMES));
  if (new Set(given).size !== given.length) fail(where, "has the same setting twice");
  return SETTING_NAMES.filter((name) => given.includes(name));
}

/** The tidy form of notation that does the case. */
function algText(cube: KPuzzle, value: unknown, where: string, pair: Pair): string {
  const given = parseAlg(text(value, where));
  if (!given.ok) fail(where, `cannot be read: ${given.problem.message.replace(/\.$/, "")}`);
  // Tidying adds spaces, so a very long one could be saved and then never read again.
  if (!parseAlg(given.alg.text).ok) fail(where, "is too long");
  const does = namePair(cube, algEffect(cube, given.alg), pair.buffer);
  if (!does || caseOf(does) !== caseOf(pair)) {
    fail(where, `does ${does ? caseOf(does) : "something other than one 3-cycle through the buffer"}, not ${caseOf(pair)}`);
  }
  return given.alg.text;
}

export function checkAlgorithm(cube: KPuzzle, value: unknown, where: string): Algorithm {
  const given = fields(value, where, [
    "id", "case", "text", "source", "faceTurns", "turnMs", "turnTiming", "hold", "isMain", "createdAt",
  ]);
  const pair = pairIn(given.case, `${where}.case`);
  const source = oneOf(given.source, `${where}.source`, ALGORITHM_SOURCES);
  const performed: Pick<Algorithm, "faceTurns" | "turnMs" | "turnTiming" | "hold"> = {
    faceTurns: null,
    turnMs: null,
    turnTiming: null,
    hold: null,
  };
  if (source === "cube") {
    const faceTurns = turns(given.faceTurns, `${where}.faceTurns`);
    const held = hold(given.hold, `${where}.hold`);
    const start = solvedState(cube);
    const does = pairBetween(cube, start, applyMoves(start, faceTurns), pair.buffer, held);
    if (!does || caseOf(does) !== caseOf(pair)) {
      fail(`${where}.faceTurns`, `do ${does ? caseOf(does) : "something other than one 3-cycle through the buffer"}, not ${caseOf(pair)}`);
    }
    performed.faceTurns = faceTurns;
    performed.turnMs = turnTimes(given.turnMs, `${where}.turnMs`, faceTurns.length);
    performed.turnTiming = timingOf(given.turnTiming, `${where}.turnTiming`, performed.turnMs);
    performed.hold = held;
  } else if (Object.keys(performed).some((name) => given[name as keyof typeof performed] !== null)) {
    fail(where, "has face turns, times or an orientation, but did not come from the cube");
  } else if (given.text === null) {
    fail(`${where}.text`, "is missing");
  }
  return {
    id: id(given.id, `${where}.id`),
    case: caseOf(pair),
    text: orNull(given.text, (value) => algText(cube, value, `${where}.text`, pair)),
    source,
    ...performed,
    isMain: flag(given.isMain, `${where}.isMain`),
    createdAt: date(given.createdAt, `${where}.createdAt`),
  };
}

export function checkSession(value: unknown, where: string): Session {
  const given = fields(value, where, [
    "id", "mode", "cube", "startedAt", "endedAt", "appVersion", "appCommit", "settings", "trainer", "caseCount",
  ]);
  return {
    id: id(given.id, `${where}.id`),
    mode: oneOf(given.mode, `${where}.mode`, SESSION_MODES),
    cube: oneOf(given.cube, `${where}.cube`, SESSION_CUBES),
    startedAt: date(given.startedAt, `${where}.startedAt`),
    endedAt: orNull(given.endedAt, (value) => date(value, `${where}.endedAt`)),
    appVersion: appVersion(given.appVersion, `${where}.appVersion`),
    appCommit: appCommit(given.appCommit, `${where}.appCommit`),
    settings: checkSettings(given.settings, `${where}.settings`),
    trainer: checkTrainer(given.trainer, `${where}.trainer`),
    caseCount: count(given.caseCount, `${where}.caseCount`),
  };
}

export function checkAttempt(value: unknown, where: string): Attempt {
  const given = fields(value, where, [
    "id", "sessionId", "number", "case", "algorithmId", "promptedAt", "endedAt", "outcome", "invalidReason", "recovered", "recoveredFrom", "hinted", "recallMs", "recallTiming", "executionMs",
    "done", "leadIn", "moves", "moveMs", "moveTiming", "startFacelets",
  ]);
  const moves = turns(given.moves, `${where}.moves`);
  const moveMs = turnTimes(given.moveMs, `${where}.moveMs`, moves.length);
  const found: Attempt = {
    id: id(given.id, `${where}.id`),
    sessionId: id(given.sessionId, `${where}.sessionId`),
    number: count(given.number, `${where}.number`),
    case: caseOf(pairIn(given.case, `${where}.case`)),
    algorithmId: orNull(given.algorithmId, (value) => id(value, `${where}.algorithmId`)),
    promptedAt: date(given.promptedAt, `${where}.promptedAt`),
    endedAt: date(given.endedAt, `${where}.endedAt`),
    outcome: oneOf(given.outcome, `${where}.outcome`, OUTCOMES),
    invalidReason: orNull(given.invalidReason, (value) => oneOf(value, `${where}.invalidReason`, INVALID_REASONS)),
    recovered: flag(given.recovered, `${where}.recovered`),
    recoveredFrom: orNull(given.recoveredFrom, (value) => laterTurn(value, `${where}.recoveredFrom`, moves.length)),
    hinted: flag(given.hinted, `${where}.hinted`),
    recallMs: orNull(given.recallMs, (value) => ms(value, `${where}.recallMs`)),
    recallTiming: orNull(given.recallTiming, (value) => oneOf(value, `${where}.recallTiming`, TIMINGS)),
    executionMs: orNull(given.executionMs, (value) => ms(value, `${where}.executionMs`)),
    done: orNull(given.done, (value) => (value === "other" ? value : caseOf(pairIn(value, `${where}.done`)))),
    leadIn: turns(given.leadIn, `${where}.leadIn`),
    moves,
    moveMs,
    moveTiming: timingOf(given.moveTiming, `${where}.moveTiming`, moveMs),
    startFacelets: orNull(given.startFacelets, (value) => possibleCube(value, `${where}.startFacelets`)),
  };

  if ((found.recallMs === null) !== (found.recallTiming === null)) {
    fail(where, "must have both recallMs and recallTiming, or neither");
  }
  if (found.executionMs !== null && !found.moveTiming) fail(where, "has an execution time, but no move has a time");
  if ((found.outcome === "invalid") !== (found.invalidReason !== null)) fail(where, "must have an invalidReason exactly when it is invalid");
  if (found.outcome === "correct" && found.done !== found.case) fail(where, "is correct, but something else was done");
  if (found.outcome === "incorrect" && found.done === found.case) fail(where, "is incorrect, but the case was done");
  if (found.recovered && found.outcome !== "correct") fail(where, "is recovered, but not correct");
  if (found.recovered !== (found.recoveredFrom !== null)) fail(where, "must have a recoveredFrom exactly when it is recovered");
  return found;
}

export function checkSolve(value: unknown, where: string): SavedSolve {
  const given = fields(value, where, [
    "id", "cube", "startedAt", "appVersion", "appCommit", "kind", "scramble", "scrambleStart", "startFacelets", "outcome",
    "memoMs", "memoTiming", "solveMs", "moves", "moveMs", "moveTiming", "settings",
  ]);
  const moves = turns(given.moves, `${where}.moves`);
  const moveMs = turnTimes(given.moveMs, `${where}.moveMs`, moves.length);
  const found: SavedSolve = {
    id: id(given.id, `${where}.id`),
    cube: oneOf(given.cube, `${where}.cube`, SESSION_CUBES),
    startedAt: date(given.startedAt, `${where}.startedAt`),
    appVersion: appVersion(given.appVersion, `${where}.appVersion`),
    appCommit: appCommit(given.appCommit, `${where}.appCommit`),
    kind: oneOf(given.kind, `${where}.kind`, SOLVE_KINDS),
    scramble: list(given.scramble, `${where}.scramble`).map((move, i) =>
      typeof move === "string" && isOuterMove(move) ? move : fail(`${where}.scramble[${i}]`, "is not a turn"),
    ),
    scrambleStart: possibleCube(given.scrambleStart, `${where}.scrambleStart`),
    startFacelets: possibleCube(given.startFacelets, `${where}.startFacelets`),
    outcome: oneOf(given.outcome, `${where}.outcome`, SOLVE_OUTCOMES),
    memoMs: orNull(given.memoMs, (value) => ms(value, `${where}.memoMs`)),
    memoTiming: orNull(given.memoTiming, (value) => oneOf(value, `${where}.memoTiming`, TIMINGS)),
    solveMs: orNull(given.solveMs, (value) => ms(value, `${where}.solveMs`)),
    moves,
    moveMs,
    moveTiming: timingOf(given.moveTiming, `${where}.moveTiming`, moveMs),
    settings: checkSettings(given.settings, `${where}.settings`),
  };
  if ((found.memoMs === null) !== (found.memoTiming === null)) fail(where, "must have both memoMs and memoTiming, or neither");
  if (found.solveMs !== null && !found.moveTiming) fail(where, "has a solving time, but no move has a time");
  return found;
}
