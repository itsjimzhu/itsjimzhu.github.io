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
import { FACES, isQuarterTurn, type QuarterTurn } from "../cube/moves";
import { applyMoves, solvedState, type KPuzzle } from "../cube/state";
import { caseOf, pairOf } from "./cases";
import {
  ALGORITHM_SOURCES,
  OUTCOMES,
  SESSION_CUBES,
  SESSION_MODES,
  TIMINGS,
  type Algorithm,
  type Attempt,
  type Result,
  type Session,
  type Settings,
} from "./types";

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

/** Longer than any attempt. */
const MAX_MS = 24 * 60 * 60 * 1000;

function ms(value: unknown, where: string, least = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(where, "is not a number");
  return value >= least && value <= MAX_MS ? value : fail(where, "is out of range");
}

function turns(value: unknown, where: string): QuarterTurn[] {
  return list(value, where).map((turn, i) =>
    typeof turn === "string" && isQuarterTurn(turn) ? turn : fail(`${where}[${i}]`, "is not a quarter turn"),
  );
}

/** Times measured from the first turn that has one. */
function turnTimes(value: unknown, where: string, count: number): (number | null)[] {
  const times = list(value, where).map((time, i) => orNull(time, (t) => ms(t, `${where}[${i}]`, -MAX_MS)));
  if (times.length !== count) fail(where, "does not have one entry for each turn");
  if ((times.find((time) => time !== null) ?? 0) !== 0) fail(where, "does not start from 0");
  return times;
}

function pairIn(value: unknown, where: string): Pair {
  return pairOf(text(value, where)) ?? fail(where, 'is not a case such as "UFR>UBL>FDR"');
}

function hold(value: unknown, where: string): Hold {
  const given = fields(value, where, ["top", "front"]);
  const found = { top: oneOf(given.top, `${where}.top`, FACES), front: oneOf(given.front, `${where}.front`, FACES) };
  return isHold(found) ? found : fail(where, "has the same or opposite faces on top and in front");
}

function buffers(value: unknown, where: string): Settings["buffers"] {
  const given = fields(value, where, ["edge", "corner"]);
  const read = (kind: PieceKind) => {
    const found = findSticker(text(given[kind], `${where}.${kind}`));
    return found?.kind === kind ? stickerName(found) : fail(`${where}.${kind}`, `is not the name of a sticker on ${kind === "edge" ? "an edge" : "a corner"}`);
  };
  return { edge: read("edge"), corner: read("corner") };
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
  buffers,
  lettering,
  hold,
};

export function checkSettings(value: unknown, where: string): Settings {
  const given = fields(value, where, ["buffers", "lettering", "hold"]);
  return {
    buffers: buffers(given.buffers, `${where}.buffers`),
    lettering: lettering(given.lettering, `${where}.lettering`),
    hold: hold(given.hold, `${where}.hold`),
  };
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
    "id", "case", "text", "source", "faceTurns", "turnMs", "hold", "isMain", "createdAt",
  ]);
  const pair = pairIn(given.case, `${where}.case`);
  const source = oneOf(given.source, `${where}.source`, ALGORITHM_SOURCES);
  const performed = { faceTurns: null, turnMs: null, hold: null } as Pick<Algorithm, "faceTurns" | "turnMs" | "hold">;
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
    performed.hold = held;
  } else if (given.faceTurns !== null || given.turnMs !== null || given.hold !== null) {
    fail(where, "has face turns, times or a hold, but did not come from the cube");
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
    "id", "mode", "cube", "startedAt", "endedAt", "appVersion", "appCommit", "settings",
  ]);
  return {
    id: id(given.id, `${where}.id`),
    mode: oneOf(given.mode, `${where}.mode`, SESSION_MODES),
    cube: oneOf(given.cube, `${where}.cube`, SESSION_CUBES),
    startedAt: date(given.startedAt, `${where}.startedAt`),
    endedAt: orNull(given.endedAt, (value) => date(value, `${where}.endedAt`)),
    appVersion: matching(given.appVersion, `${where}.appVersion`, /^\d{1,4}\.\d{1,4}\.\d{1,4}$/, 'a version such as "0.0.1"'),
    // Only the full 40 digits: 12 of them could be a MAC address.
    appCommit: orNull(given.appCommit, (value) =>
      matching(value, `${where}.appCommit`, /^[0-9a-f]{40}$/, "a full Git commit"),
    ),
    settings: checkSettings(given.settings, `${where}.settings`),
  };
}

export function checkAttempt(value: unknown, where: string): Attempt {
  const given = fields(value, where, [
    "id", "sessionId", "case", "promptedAt", "outcome", "recovered", "recallMs", "recallTiming", "executionMs",
    "done", "moves", "moveMs", "moveTiming", "startFacelets",
  ]);
  const moves = turns(given.moves, `${where}.moves`);
  const timing = (name: "recallTiming" | "moveTiming") =>
    orNull(given[name], (value) => oneOf(value, `${where}.${name}`, TIMINGS));
  const found: Attempt = {
    id: id(given.id, `${where}.id`),
    sessionId: id(given.sessionId, `${where}.sessionId`),
    case: caseOf(pairIn(given.case, `${where}.case`)),
    promptedAt: date(given.promptedAt, `${where}.promptedAt`),
    outcome: oneOf(given.outcome, `${where}.outcome`, OUTCOMES),
    recovered: flag(given.recovered, `${where}.recovered`),
    recallMs: orNull(given.recallMs, (value) => ms(value, `${where}.recallMs`)),
    recallTiming: timing("recallTiming"),
    executionMs: orNull(given.executionMs, (value) => ms(value, `${where}.executionMs`)),
    done: orNull(given.done, (value) => (value === "other" ? value : caseOf(pairIn(value, `${where}.done`)))),
    moves,
    moveMs: turnTimes(given.moveMs, `${where}.moveMs`, moves.length),
    moveTiming: timing("moveTiming"),
    startFacelets: orNull(given.startFacelets, (value) => {
      const facelets = text(value, `${where}.startFacelets`);
      return readPieces(facelets).ok ? facelets : fail(`${where}.startFacelets`, "is not a possible cube");
    }),
  };

  const timed = found.moveMs.some((time) => time !== null);
  if ((found.recallMs === null) !== (found.recallTiming === null)) {
    fail(where, "must have both recallMs and recallTiming, or neither");
  }
  if (timed !== (found.moveTiming !== null)) fail(where, "must have a moveTiming exactly when a move has a time");
  if (found.executionMs !== null && !timed) fail(where, "has an execution time, but no move has a time");
  if (found.outcome === "correct" && found.done !== found.case) fail(where, "is correct, but something else was done");
  if (found.outcome === "incorrect" && found.done === found.case) fail(where, "is incorrect, but the case was done");
  if (found.recovered && found.outcome !== "correct") fail(where, "is recovered, but not correct");
  return found;
}
