/**
 * When each pair comes back, worked out only from saved sessions and attempts. It is never
 * saved. Pure: no clock, no storage, no time zone, no random numbers, so the same attempts and
 * algorithms give the same schedule on every device, in whatever order they come. The time now
 * only tells which attempts have an impossible date.
 *
 *     const schedule = scheduleOf(cube, sessions, attempts, { algorithms, nowMs });
 *
 * 1. Every attempt says "again", "right" or nothing: see `verdictOf` in results.ts. Three kinds
 *    of attempts say nothing either: wrong ones done in another solving orientation than the
 *    setting, timeouts while nobody was there, and a "don't know" that he took back with Retry.
 * 2. For each pair, only the first try after `gapMs` without that pair is a review. The rest
 *    are repeats. They change nothing, except that a pair never got right before becomes
 *    "learned" with its first right one.
 * 3. A right review is hard, good or easy, compared with his own earlier reviews.
 * 4. FSRS-6 turns the grades into a memory and a number of days.
 * 5. A pair that is right at its very first try was known before the app. Sorting finds
 *    hundreds of those at once, and FSRS would give them all the same day. So at most
 *    `knownADay` of them get one day. Those he took longest to recall come first.
 * 6. Another main algorithm is another movement, so the pair starts again: see `isAnother`. An
 *    algorithm that no longer exists says nothing, so a list that was deleted and imported again
 *    changes nothing.
 * 7. Attempts from the future were made while the clock was wrong. Nothing says when they really
 *    were, so they count as older than all others: see `inOrder`.
 */
import { FSRS6Model, FSRS6_DEFAULT_WEIGHTS } from "ts-fsrs/models/fsrs-6";
import { toFaceTurns } from "../algs/faceTurns";
import type { Hold } from "../algs/hold";
import { parseAlg } from "../algs/notation";
import { pairBetween } from "../algs/pairs";
import { sticker, type PieceKind } from "../algs/stickers";
import { applyMoves, parseFacelets, type KPuzzle } from "../cube/state";
import { oldestFirst } from "../storage/order";
import type { Algorithm, Attempt, Session } from "../storage/types";
import { pairOfCase } from "./cases";
import { holdsAlong, likelyHold, MISFITS, type Misfit } from "./holds";
import { executionOf, middle, recallOf, verdictOf } from "./results";
import { byPlace, turnsKey } from "./undo";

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
  /** The same for the time that a new pair takes. */
  enoughNew: 10,
  latestNew: 30,
  /** An attempt this far after now has a wrong date. */
  aheadMs: DAY,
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
  /** When it was first right. Null while it is new, and if it was right at its very first try: then he knew it before. */
  taughtAt: string | null;
  /** The last try of any sort that says something. */
  lastAt: string;
  reviews: readonly { attemptId: string; at: string; grade: Grade }[];
  /** The main algorithm at the last try that had one. It may be gone since. */
  algorithmId: string | null;
}

export interface Schedule {
  /** By case. A pair without one has never been tried, or no try said anything. */
  cards: ReadonlyMap<string, Card>;
  /** His middle time for a right review, recall and turning together. Null until there are enough. */
  reviewMs: Readonly<Record<PieceKind, number | null>>;
  /** His middle time for a new pair, from the first prompt of that session until it was right. Null until there are enough. */
  newMs: number | null;
  /** Those that exist, by id. For `isAnother`. */
  algorithms: ReadonlyMap<string, SavedAlgorithm>;
}

/** What this needs of a saved algorithm. */
export type SavedAlgorithm = Pick<Algorithm, "id" | "text" | "faceTurns" | "hold">;

export interface ScheduleOptions {
  /** All that are saved, main or not. One that is left out counts as deleted. */
  algorithms: readonly SavedAlgorithm[];
  nowMs: number;
  /** Grades that he gave himself, or null for "do not count this", by attempt. Nothing saves them yet. */
  corrections?: ReadonlyMap<string, Grade | null>;
}

const model = FSRS6Model.create({ config: { weights: [...FSRS6_DEFAULT_WEIGHTS], enableShortTerm: false, numRelearningSteps: 0 } });

const kindOf = (name: string): PieceKind => sticker(pairOfCase(name).buffer).kind;

export function scheduleOf(
  cube: KPuzzle,
  sessions: readonly Session[],
  attempts: readonly Attempt[],
  { algorithms: saved, nowMs, corrections = new Map() }: ScheduleOptions,
): Schedule {
  // The simulated cube says nothing about him.
  const from = new Map(sessions.filter((session) => session.cube === "bluetooth").map((session) => [session.id, session]));
  const all = inOrder(attempts.filter((attempt) => from.has(attempt.sessionId)), nowMs);
  const algorithms = new Map(saved.map((algorithm) => [algorithm.id, algorithm]));
  const isOtherByHand = comparedByHand(all, from, algorithms);
  const bySession = groupBy(all, ({ sessionId }) => sessionId);
  const ignored = new Set([...inOtherHold(cube, bySession, from), ...nobodyThere(bySession.values()), ...takenBack(bySession.values())]);

  const cards = new Map<string, Card>();
  /** Of right reviews so far: recall, turning for each turn, and both together. */
  const times = {
    corner: { recall: [] as number[], perTurn: [] as number[], whole: [] as number[] },
    edge: { recall: [] as number[], perTurn: [] as number[], whole: [] as number[] },
  };
  const turning = new Map<string, number[]>();
  /** Pairs that were asked since their last review without a result. */
  const asked = new Set<string>();
  const known: Known[] = [];
  /** What each pair took in the session that it was last asked in. */
  const spent = new Map<string, { sessionId: string; ms: number }>();
  const newTimes: number[] = [];

  for (const attempt of all) {
    const { case: name, algorithmId, promptedAt } = attempt;
    const at = Date.parse(promptedAt);
    const earlier = spent.get(name);
    const took = Math.max(0, Date.parse(attempt.endedAt) - at);
    spent.set(name, { sessionId: attempt.sessionId, ms: took + (earlier?.sessionId === attempt.sessionId ? earlier.ms : 0) });
    const given = corrections.get(attempt.id);
    const own = given === undefined ? undefined : given === null ? null : given === "again" ? "again" : "right";
    const verdict = own !== undefined ? own : ignored.has(attempt.id) ? null : verdictOf(attempt);
    if (verdict === null) {
      asked.add(name);
      continue;
    }

    const before = cards.get(name);
    // Another main algorithm is another movement: start again.
    const isOther = before !== undefined && (isAnother(algorithms, before.algorithmId, algorithmId) || isOtherByHand(name, before.algorithmId, algorithmId));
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
    let recallMs: number | null = null;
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
      recallMs = recall;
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
    const days = grade === "again" ? 1 : daysUntil(model.nextInterval(memory, RULES.goal), `${name} ${reviews.length}`);
    // Not a hard one: he may not know that so well.
    if (before === undefined && (grade === "good" || grade === "easy")) known.push({ name, at, days, recallMs });
    const taughtAt = card.learned ? card.taughtAt : before === undefined ? null : promptedAt;
    if (!card.learned && taughtAt !== null) newTimes.push(spent.get(name)!.ms);
    cards.set(name, { ...next, learned: true, taughtAt, memory, reviews, days, reviewedAt: promptedAt, dueAt: dateOf(at + days * DAY) });
  }
  for (const [{ name, at }, days] of spread(known)) {
    const card = cards.get(name)!;
    // Unless it was reviewed since.
    if (Date.parse(card.reviewedAt ?? "") === at) cards.set(name, { ...card, days, dueAt: dateOf(at + days * DAY) });
  }
  return {
    cards,
    reviewMs: { corner: usual(times.corner.whole), edge: usual(times.edge.whole) },
    newMs: usual(newTimes, RULES.enoughNew, RULES.latestNew),
    algorithms,
  };
}

const dateOf = (ms: number) => new Date(ms).toISOString();

const NEW_CARD = { learned: false, dueAt: null, days: null, memory: null, reviewedAt: null, taughtAt: null, reviews: [], algorithmId: null } as const;

/**
 * Whether these are two different movements, so that a pair that goes from one to the other is
 * new again. Only if both algorithms still exist: a deleted one says nothing, because the same
 * may have been added again. Nor are two with the same turns different.
 */
export function isAnother(algorithms: Schedule["algorithms"], before: string | null, now: string | null): boolean {
  if (before === null || now === null || before === now) return false;
  const [a, b] = [algorithms.get(before), algorithms.get(now)];
  return a !== undefined && b !== undefined && movementOf(a) !== movementOf(b);
}

const movements = new WeakMap<SavedAlgorithm, string>();

/** The same text for the same turns, seen by the person. One from the cube counts as it was done. */
function movementOf(algorithm: SavedAlgorithm): string {
  let movement = movements.get(algorithm);
  if (movement === undefined) {
    const { id, text, faceTurns, hold } = algorithm;
    const parsed = text === null ? null : parseAlg(text);
    if (faceTurns && hold) movement = turnsKey(byPlace(faceTurns, hold));
    // In this hold, places and colours have the same names.
    else movement = parsed?.ok ? turnsKey(toFaceTurns(parsed.alg, { top: "U", front: "F" }).moves.flat()) : id;
    movements.set(algorithm, movement);
  }
  return movement;
}

/**
 * For a pair that started again before its old algorithm was deleted: its own attempts still show
 * the change. It counts only if he did the new algorithm's turns, and never did them before.
 * If the new one is gone too, because its list was imported again, one that exists must have those
 * turns, and none may have the old ones. Whatever is less clear than that keeps the pair as it was.
 */
function comparedByHand(all: readonly Attempt[], from: ReadonlyMap<string, Session>, algorithms: Schedule["algorithms"]) {
  let byCase: Map<string, Attempt[]> | null = null;
  const seen = new Map<string, Set<string>>();
  const turnsWith = (name: string, algorithmId: string) => {
    const key = `${name} ${algorithmId}`;
    let turns = seen.get(key);
    if (!turns) {
      byCase ??= groupBy(all, (attempt) => attempt.case);
      const right = byCase.get(name)!.filter((a) => a.algorithmId === algorithmId && a.outcome === "correct" && !a.recovered);
      seen.set(key, (turns = new Set(right.map((a) => turnsKey(byPlace(a.moves, from.get(a.sessionId)!.settings.hold))))));
    }
    return turns;
  };
  let existing: Set<string> | null = null;
  return (name: string, before: string | null, now: string | null): boolean => {
    if (before === null || now === null || before === now || algorithms.has(before)) return false;
    const old = turnsWith(name, before);
    if (old.size === 0) return false;
    const algorithm = algorithms.get(now);
    if (algorithm) return !old.has(movementOf(algorithm)) && turnsWith(name, now).has(movementOf(algorithm));
    const exists = (existing ??= new Set([...algorithms.values()].map(movementOf)));
    return ![...old].some((turns) => exists.has(turns)) && [...turnsWith(name, now)].some((turns) => exists.has(turns));
  };
}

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

// ---- Dates

/**
 * Oldest first, with those from the future moved to a day before all others. So they still show
 * what he had learned, and everything done with a right clock counts after them. If there is
 * nothing else, all of them are long ago, so that every pair is due. Their distances stay.
 */
function inOrder(attempts: readonly Attempt[], nowMs: number): Attempt[] {
  const sorted = [...attempts].sort(oldestFirst);
  const isAhead = ({ promptedAt }: Attempt) => Date.parse(promptedAt) > nowMs + RULES.aheadMs;
  if (sorted.length === 0 || !isAhead(sorted.at(-1)!)) return sorted;
  const first = sorted.findIndex(isAhead);
  const [real, future] = [sorted.slice(0, first), sorted.slice(first)];
  const last = first > 0 ? Date.parse(real[0].promptedAt) - DAY : nowMs - RULES.mostDays * DAY;
  const by = last - Date.parse(future.at(-1)!.promptedAt);
  const moved = (iso: string) => dateOf(Date.parse(iso) + by);
  return [...future.map((attempt) => ({ ...attempt, promptedAt: moved(attempt.promptedAt), endedAt: moved(attempt.endedAt) })), ...real];
}

interface Known {
  name: string;
  at: number;
  /** By FSRS. */
  days: number;
  recallMs: number | null;
}

/**
 * In how many days those that he knew before come back: at most `knownADay` on one day. Whenever
 * more are asked, all that still wait are placed again, those with the longest recall first. So
 * dates only change on days when he finds out about more. Days are counted from 1970, in UTC.
 */
function spread(known: readonly Known[]): Map<Known, number> {
  const usually = (kind: PieceKind) => middle(known.filter(({ name }) => kindOf(name) === kind).map(({ recallMs }) => recallMs));
  const middles = { corner: usually("corner"), edge: usually("edge") };
  const slowness = new Map(known.map((k) => [k, ratio(k.recallMs, middles[kindOf(k.name)]) ?? 1]));
  const dayOf = ({ at }: Known) => Math.floor(at / DAY);
  const comes = new Map<Known, number>();
  const count = new Map<number, number>();
  const add = (day: number, by: number) => count.set(day, (count.get(day) ?? 0) + by);
  let waiting: Known[] = [];
  for (const [today, asked] of groupBy(known, dayOf)) {
    waiting = waiting.filter((k) => comes.get(k)! > today);
    waiting.forEach((k) => add(comes.get(k)!, -1));
    // Sorting keeps the order in which equal ones were asked.
    waiting = [...waiting, ...asked].sort((a, b) => slowness.get(b)! - slowness.get(a)!);
    for (const k of waiting) {
      let day = Math.max(dayOf(k) + k.days, today + 1);
      while (day < dayOf(k) + RULES.mostDays && (count.get(day) ?? 0) >= RULES.knownADay) day++;
      comes.set(k, day);
      add(day, 1);
    }
  }
  return new Map(known.map((k) => [k, comes.get(k)! - dayOf(k)]));
}

// ---- Attempts that say nothing about him

/**
 * Wrong ones that were right in one other hold, three or more in a row: the setting was wrong, not
 * he. The last is often still open when he takes the app's offer of that hold. Then it is saved as
 * invalid, so an invalid one counts here too if it fits another hold.
 */
function inOtherHold(cube: KPuzzle, sessions: ReadonlyMap<string, readonly Attempt[]>, from: ReadonlyMap<string, Session>): Set<string> {
  const found = new Set<string>();
  for (const [id, attempts] of sessions) {
    const own = from.get(id)!.settings.hold;
    let run: Attempt[] = [];
    const close = () => {
      const all = run.length < MISFITS ? [] : run.map((attempt) => misfitOf(cube, attempt, own));
      const misfits = all.filter(({ holds, outcome }) => outcome !== "invalid" || holds.length > 0);
      for (let end = MISFITS; end <= misfits.length; end++) {
        const hold = likelyHold(misfits.slice(0, end));
        if (hold) misfits.forEach(({ id, holds }) => holds.includes(hold) && found.add(id));
      }
      run = [];
    };
    for (const attempt of attempts) {
      if (attempt.outcome === "correct") close();
      else if (attempt.outcome === "invalid" ? attempt.moves.length > 0 : attempt.done !== null) run.push(attempt);
    }
    close();
  }
  return found;
}

function misfitOf(cube: KPuzzle, { id, case: name, outcome, done, moves, startFacelets }: Attempt, own: Hold): Misfit & Pick<Attempt, "id" | "outcome"> {
  const start = startFacelets === null ? null : parseFacelets(cube, startFacelets);
  const holds = start?.ok ? holdsAlong(cube, start.state, moves, name, own) : [];
  // What was done is not saved with an invalid one.
  const noPair = outcome !== "invalid" ? done === "other" : start?.ok === true && !pairBetween(cube, start.state, applyMoves(start.state, moves), pairOfCase(name).buffer, own);
  return { id, name, outcome, noPair, holds };
}

/**
 * A "don't know" while sorting that he took back with Retry. Nothing marks it, but the pair is
 * asked again right after a prompt that he did not answer, and without its algorithm. Had he
 * looked at that before he skipped, it would be shown again.
 */
function takenBack(sessions: Iterable<readonly Attempt[]>): Set<string> {
  const found = new Set<string>();
  for (const attempts of sessions) {
    const inTurn = [...attempts].sort((a, b) => a.number - b.number);
    inTurn.forEach((skip, i) => {
      if (skip.outcome !== "skipped" || !skip.hinted || skip.moves.length > 0) return;
      let next = i + 1;
      while (next < inTurn.length && inTurn[next].case !== skip.case && isUnanswered(inTurn[next])) next++;
      const again = inTurn[next];
      // With another prompt in between, whether that was saved or not.
      if (again?.case === skip.case && !again.hinted && again.number > skip.number + 1) found.add(skip.id);
    });
  }
  return found;
}

/** He turned to another pair instead. */
const isUnanswered = ({ outcome, moves, hinted }: Attempt) => (moves.length === 0 ? outcome === "invalid" : outcome === "skipped" && !hinted);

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

// ---- Lists and numbers

/** Each in the order of the list. */
function groupBy<T, K>(list: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of list) {
    const group = groups.get(keyOf(item));
    if (group) group.push(item);
    else groups.set(keyOf(item), [item]);
  }
  return groups;
}

const usual = (list: readonly number[], least = RULES.enough, latest = RULES.latest) => (list.length < least ? null : middle(list.slice(-latest)));

/** A recall is 0 if he turned while the pair was still being said. With 0 as the usual one there is nothing to compare. */
const ratio = (time: number | null, usually: number | null) => (time === null || !usually ? null : time / usually);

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
