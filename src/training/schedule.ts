/**
 * When each pair comes back, worked out only from saved sessions and attempts. It is never
 * saved. Pure: no clock, no storage, no time zone, no random numbers, so the same attempts
 * give the same schedule on every device, in whatever order they come.
 *
 *     const schedule = scheduleOf(cube, sessions, attempts);
 *
 * 1. Every attempt says "again", "right" or nothing: see `verdictOf` in results.ts. Two kinds
 *    of attempts say nothing either: wrong ones done in another solving orientation than the
 *    setting, and timeouts while nobody was there.
 * 2. For each pair, only the first try after `gapMs` without that pair is a review. The rest
 *    are repeats. They change nothing, except that a pair never got right before becomes
 *    "learned" with its first right one.
 * 3. A right review is hard, good or easy, compared with his own earlier reviews.
 * 4. FSRS-6 turns the grades into a memory and a number of days.
 * 5. A pair that is right at its very first try was known before the app. Sorting finds
 *    hundreds of those at once, and FSRS would give them all the same day. So at most
 *    `knownADay` of them get one day, and the next ones the day after, in the order asked.
 */
import { FSRS6Model, FSRS6_DEFAULT_WEIGHTS } from "ts-fsrs/models/fsrs-6";
import { sticker, type PieceKind } from "../algs/stickers";
import { applyMoves, parseFacelets, type KPuzzle } from "../cube/state";
import { oldestFirst } from "../storage/order";
import type { Attempt, Session } from "../storage/types";
import { pairOfCase } from "./cases";
import { holdsFor, likelyHold, MISFITS, type Misfit } from "./holds";
import { executionOf, middle, recallOf, verdictOf } from "./results";

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export const RULES = {
  /** A try is a review if the pair was not done for this long. Not calendar days, so no time zone. */
  gapMs: 8 * HOUR,
  /** The chance to recall a pair at which it comes back. */
  goal: 0.9,
  mostDays: 90,
  /** Of the pairs that he knew before, this many come back on one day. */
  knownADay: 25,
  /** Compared with his usual times. These and the next four are guesses: check them after about 500 reviews. */
  slow: 2,
  quick: 0.7,
  /** Reviews of the same kind of piece needed before times count, and how many of the latest are used. */
  enough: 20,
  latest: 100,
  /** The same for the turning time of one pair. */
  enoughOfPair: 3,
  latestOfPair: 5,
  /** This many timeouts in a row without a turn: nobody was there. As IDLE_TIMEOUTS in session.ts. */
  nobody: 3,
};

export type Grade = "again" | "hard" | "good" | "easy";
const NUMBER = { again: 1, hard: 2, good: 3, easy: 4 } as const;

export interface Card {
  case: string;
  /** False until it was right once without help. Such a pair is still "new", however often it was tried. */
  learned: boolean;
  /** Null while not learned. */
  dueAt: string | null;
  days: number | null;
  memory: { stability: number; difficulty: number } | null;
  reviewedAt: string | null;
  /** The last try of any sort that says something. */
  lastAt: string;
  reviews: readonly { attemptId: string; at: string; grade: Grade }[];
  /** The main algorithm at the last try that had one. */
  algorithmId: string | null;
}

export interface Schedule {
  /** By case. A pair without one has never been tried, or no try said anything. */
  cards: ReadonlyMap<string, Card>;
  /** His middle time for a right review, recall and turning together. Null until there are enough. */
  reviewMs: Readonly<Record<PieceKind, number | null>>;
}

const model = FSRS6Model.create({ config: { weights: [...FSRS6_DEFAULT_WEIGHTS], enableShortTerm: false, numRelearningSteps: 0 } });

const kindOf = (name: string): PieceKind => sticker(pairOfCase(name).buffer).kind;

/**
 * `corrections` are grades that he gave himself, or null for "do not count this", by attempt.
 * Nothing saves them yet.
 */
export function scheduleOf(
  cube: KPuzzle,
  sessions: readonly Session[],
  attempts: readonly Attempt[],
  corrections: ReadonlyMap<string, Grade | null> = new Map(),
): Schedule {
  // The simulated cube says nothing about him.
  const from = new Map(sessions.filter((session) => session.cube === "bluetooth").map((session) => [session.id, session]));
  const all = attempts.filter((attempt) => from.has(attempt.sessionId)).sort(oldestFirst);
  const bySession = new Map<string, Attempt[]>();
  for (const attempt of all) {
    const list = bySession.get(attempt.sessionId);
    if (list) list.push(attempt);
    else bySession.set(attempt.sessionId, [attempt]);
  }
  const ignored = new Set([...inOtherHold(cube, bySession.values()), ...nobodyThere(bySession.values())]);

  const cards = new Map<string, Card>();
  /** Of right reviews so far: recall, turning for each turn, and both together. */
  const times = {
    corner: { recall: [] as number[], perTurn: [] as number[], whole: [] as number[] },
    edge: { recall: [] as number[], perTurn: [] as number[], whole: [] as number[] },
  };
  const turning = new Map<string, number[]>();
  /** Pairs that were asked since their last review without a result. */
  const asked = new Set<string>();
  /** How many pairs known before come back on each day, counted from 1970. */
  const knownOn = new Map<number, number>();

  for (const attempt of all) {
    const { case: name, algorithmId, promptedAt } = attempt;
    const at = Date.parse(promptedAt);
    const given = corrections.get(attempt.id);
    const own = given === undefined ? undefined : given === null ? null : given === "again" ? "again" : "right";
    const verdict = own !== undefined ? own : ignored.has(attempt.id) ? null : verdictOf(attempt);
    if (verdict === null) {
      asked.add(name);
      continue;
    }

    const before = cards.get(name);
    // Another main algorithm is another movement: start again.
    const isOther = before !== undefined && isAnother(before, algorithmId);
    if (isOther) turning.delete(name);
    const card: Card = before && !isOther ? before : { ...NEW_CARD, case: name, lastAt: promptedAt };
    const isReview = card === before ? at - Date.parse(card.lastAt) >= RULES.gapMs : true;
    const next: Card = { ...card, lastAt: promptedAt, algorithmId: algorithmId ?? card.algorithmId };
    // Not learned yet, and still not. Or a repeat, which counts for nothing once it is learned.
    if (card.learned ? !isReview : verdict === "again") {
      cards.set(name, next);
      continue;
    }

    let grade: Grade = "again";
    if (verdict === "right" && isReview) {
      const { trainer, caseCount } = from.get(attempt.sessionId)!;
      const ofKind = times[kindOf(name)];
      const ofPair = turning.get(name) ?? [];
      // With one pair he knew what came next.
      const recall = caseCount < 2 ? null : recallOf(attempt);
      const execution = executionOf(attempt);
      const turns = attempt.moves.length;
      const perTurn = usual(ofKind.perTurn);
      const recallIs = ratio(recall, usual(ofKind.recall));
      const turningIs = ratio(execution, usual(ofPair, RULES.enoughOfPair, RULES.latestOfPair) ?? (perTurn === null ? null : perTurn * turns));
      const mayBeEasy = !asked.has(name) && !trainer.besideInverse && recallIs !== null && turningIs !== null;
      if (attempt.recovered || (recallIs ?? 1) > RULES.slow || (turningIs ?? 1) > RULES.slow) grade = "hard";
      else if (mayBeEasy && recallIs <= RULES.quick && turningIs <= 1) grade = "easy";
      else grade = "good";
      if (recall !== null) ofKind.recall.push(recall);
      if (execution !== null && turns > 0) {
        ofKind.perTurn.push(execution / turns);
        turning.set(name, [...ofPair, execution]);
      }
      if (recall !== null && execution !== null) ofKind.whole.push(recall + execution);
    }
    if (given) grade = given;
    asked.delete(name);

    const elapsedDays = card.reviewedAt === null ? 0 : Math.max(1, Math.round((at - Date.parse(card.reviewedAt)) / DAY));
    const memory = model.step({ memoryState: card.memory, elapsedDays, rating: NUMBER[grade] });
    const reviews = [...card.reviews, { attemptId: attempt.id, at: promptedAt, grade }];
    let days = grade === "again" ? 1 : daysUntil(model.nextInterval(memory, RULES.goal), `${name} ${reviews.length}`);
    // Not a hard one: he may not know that so well.
    if (before === undefined && (grade === "good" || grade === "easy")) {
      const on = (wait: number) => Math.floor(at / DAY) + wait;
      while (days < RULES.mostDays && (knownOn.get(on(days)) ?? 0) >= RULES.knownADay) days++;
      knownOn.set(on(days), (knownOn.get(on(days)) ?? 0) + 1);
    }
    cards.set(name, { ...next, learned: true, memory, reviews, days, reviewedAt: promptedAt, dueAt: new Date(at + days * DAY).toISOString() });
  }
  return { cards, reviewMs: { corner: usual(times.corner.whole), edge: usual(times.edge.whole) } };
}

const NEW_CARD = { learned: false, dueAt: null, days: null, memory: null, reviewedAt: null, reviews: [], algorithmId: null } as const;

/** Whether the main algorithm is no longer the one of this card, so that the pair is new again. */
export const isAnother = (card: Card, algorithmId: string | null): boolean =>
  algorithmId !== null && card.algorithmId !== null && algorithmId !== card.algorithmId;

/** The chance to recall it then, from 0 to 1. 0 if it is not learned. */
export function chanceAt(card: Card, atMs: number): number {
  if (card.memory === null) return 0;
  return model.forgettingCurve(card.memory, Math.max(0, (atMs - Date.parse(card.reviewedAt!)) / DAY));
}

/** For sorting: lowest chance first, and always the same order. */
export const byChance = (nowMs: number) => {
  const chances = new Map<Card, number>();
  const chance = (card: Card) => {
    let known = chances.get(card);
    if (known === undefined) chances.set(card, (known = chanceAt(card, nowMs)));
    return known;
  };
  return (a: Card, b: Card) => chance(a) - chance(b) || (a.case < b.case ? -1 : a.case > b.case ? 1 : 0);
};

/** Learned, back before the end of his day, and not done for `gapMs`. Only `endOfDayMs` knows where he is. */
export const isDue = (card: Card, nowMs: number, endOfDayMs: number): boolean =>
  card.dueAt !== null && Date.parse(card.dueAt) < endOfDayMs && nowMs - Date.parse(card.lastAt) >= RULES.gapMs;

/** Due pairs, those most likely forgotten first. */
export function dueNow({ cards }: Schedule, nowMs: number, endOfDayMs: number): Card[] {
  return [...cards.values()].filter((card) => isDue(card, nowMs, endOfDayMs)).sort(byChance(nowMs));
}

// ---- Attempts that say nothing about him

/** Wrong ones that were right in one other hold, three or more in a row: the setting was wrong, not he. */
function inOtherHold(cube: KPuzzle, sessions: Iterable<readonly Attempt[]>): Set<string> {
  const found = new Set<string>();
  for (const attempts of sessions) {
    let run: Attempt[] = [];
    const close = () => {
      const misfits = run.length < MISFITS ? [] : run.map((attempt) => misfitOf(cube, attempt));
      for (let end = MISFITS; end <= misfits.length; end++) {
        const hold = likelyHold(misfits.slice(0, end));
        if (hold) misfits.forEach(({ holds }, i) => holds.includes(hold) && found.add(run[i].id));
      }
      run = [];
    };
    for (const attempt of attempts) {
      if (attempt.outcome === "correct") close();
      else if (attempt.outcome !== "invalid" && attempt.done !== null) run.push(attempt);
    }
    close();
  }
  return found;
}

function misfitOf(cube: KPuzzle, { case: name, done, moves, startFacelets }: Attempt): Misfit {
  const start = startFacelets === null ? null : parseFacelets(cube, startFacelets);
  return { name, noPair: done === "other", holds: start?.ok ? holdsFor(cube, start.state, applyMoves(start.state, moves), name) : [] };
}

function nobodyThere(sessions: Iterable<readonly Attempt[]>): Set<string> {
  const found = new Set<string>();
  for (const attempts of sessions) {
    let run: string[] = [];
    const close = () => {
      if (run.length >= RULES.nobody) run.forEach((id) => found.add(id));
      run = [];
    };
    for (const { id, outcome, moves } of attempts) {
      if (outcome === "timeout" && moves.length === 0) run.push(id);
      else close();
    }
    close();
  }
  return found;
}

// ---- Numbers

const usual = (list: readonly number[], least = RULES.enough, latest = RULES.latest) => (list.length < least ? null : middle(list.slice(-latest)));

const ratio = (time: number | null, usually: number | null) => (time === null || usually === null ? null : time / usually);

/** Up to a tenth earlier, so that pairs learned together do not always come back together. Never later. */
function daysUntil(interval: number, seed: string): number {
  return Math.max(1, Math.round(Math.min(interval, RULES.mostDays) * (0.9 + 0.1 * spreadOf(seed))));
}

/** From 0 to 1, always the same for the same text (FNV-1a). */
function spreadOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0) / 4294967295;
}
