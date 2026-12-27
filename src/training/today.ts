/**
 * What to practise: today's list, a sorting round, and the weakest pairs. Pure. All of it
 * comes from the schedule, so call these again after every round, with a new schedule.
 *
 * Give the lists to `createSession` with `once: "right"` for today and `once: "asked"` for
 * sorting. The session decides the order inside a round.
 */
import { sticker, type PieceKind } from "../algs/stickers";
import { inverseCase, pairOfCase } from "./cases";
import { byChance, DAY, isAnother, isDue, RULES, type Card, type Schedule } from "./schedule";

export const LIST_RULES = {
  /** For a review, until there are enough times to use his own. */
  reviewMs: 8_000,
  /** Of his middle time for a right one. The rest is for misses, which take longer, and for pauses. */
  timesMiddle: 1.5,
  newMs: 60_000,
  /** New pairs for each minute of the round, and at most: 4, 8 and 15 for 5, 10 and 20 minutes. */
  newEachMinute: 0.8,
  mostNew: 15,
  /** Sorting is worth offering while more pairs than this were never tried. */
  offerSorting: 100,
};

/** One that he can practise: it has an algorithm. */
export interface ListPair {
  /** As in storage/cases.ts. */
  case: string;
  /** Its main algorithm now, or null if there is none. */
  algorithmId: string | null;
}

export interface TodayOptions<P extends ListPair> {
  schedule: Schedule;
  /** All of them, in the order in which new ones are to be learned: by letters. */
  pairs: readonly P[];
  /** How long the round may take. */
  minutes: number;
  nowMs: number;
  /** When his day ends, such as the next 4 in the morning where he is. */
  endOfDayMs: number;
  /** Instead of the number that goes with the minutes. 0 for reviews only. */
  mostNew?: number;
}

export interface Today<P extends ListPair> {
  /** To review in this round, weakest first. */
  due: P[];
  /** To learn in this round. Only if everything due fits. */
  fresh: P[];
  /** Due as well, but too many for this round. */
  dueLeft: number;
  /** New as well, for another day. */
  freshLeft: number;
  /** What the round should take. */
  estimateMs: number;
  /**
   * How many come back tomorrow, the day after, and so on, as far as the schedule goes. Those in
   * `due` and `dueLeft` are not among them: work this out again after the round.
   */
  ahead: number[];
}

const kindOf = (name: string): PieceKind => sticker(pairOfCase(name).buffer).kind;

function reviewMs({ reviewMs: middle }: Schedule, name: string): number {
  const own = middle[kindOf(name)];
  return own === null ? LIST_RULES.reviewMs : own * LIST_RULES.timesMiddle;
}

/** Never right yet, or not with the algorithm that is the main one now. */
export function isNew({ cards }: Schedule, { case: name, algorithmId }: ListPair): boolean {
  const card = cards.get(name);
  return !card?.learned || isAnother(card, algorithmId);
}

/** The learned ones, with their cards. */
const learned = <P extends ListPair>(schedule: Schedule, pairs: readonly P[]): { pair: P; card: Card }[] =>
  pairs.filter((pair) => !isNew(schedule, pair)).map((pair) => ({ pair, card: schedule.cards.get(pair.case)! }));

/** The first ones that fit in this time, but always one. */
function fitting<P extends ListPair>(schedule: Schedule, pairs: readonly P[], ms: number): { chosen: P[]; ms: number } {
  let [count, used] = [0, 0];
  for (const { case: name } of pairs) {
    const next = used + reviewMs(schedule, name);
    if (count > 0 && next > ms) break;
    count++;
    used = next;
  }
  return { chosen: pairs.slice(0, count), ms: used };
}

export function todayOf<P extends ListPair>({ schedule, pairs, minutes, nowMs, endOfDayMs, mostNew }: TodayOptions<P>): Today<P> {
  const known = learned(schedule, pairs);
  const order = byChance(nowMs);
  const allDue = known.filter(({ card }) => isDue(card, nowMs, endOfDayMs)).sort((a, b) => order(a.card, b.card));
  const isListed = new Set(allDue.map(({ card }) => card));
  const reviews = fitting(schedule, allDue.map(({ pair }) => pair), minutes * 60_000);
  const dueLeft = allDue.length - reviews.chosen.length;

  // A new main algorithm first, then those tried but never right, then the rest as given.
  const rank = ({ case: name }: P) => {
    const card = schedule.cards.get(name);
    return card?.learned ? 0 : card ? 1 : 2;
  };
  const allNew = pairs.filter((pair) => isNew(schedule, pair)).sort((a, b) => rank(a) - rank(b));
  const most = mostNew ?? Math.min(LIST_RULES.mostNew, Math.round(minutes * LIST_RULES.newEachMinute));
  const room = Math.floor((minutes * 60_000 - reviews.ms) / LIST_RULES.newMs);
  const fresh = dueLeft > 0 ? [] : allNew.slice(0, Math.max(0, Math.min(most, room)));

  const ahead = Array.from({ length: RULES.mostDays + 1 }, () => 0);
  for (const { card } of known) {
    // One that is due but was just drilled counts for tomorrow.
    if (!isListed.has(card)) ahead[Math.min(RULES.mostDays, Math.max(0, Math.floor((Date.parse(card.dueAt!) - endOfDayMs) / DAY)))]++;
  }
  return {
    due: reviews.chosen,
    fresh,
    dueLeft,
    freshLeft: allNew.length - fresh.length,
    estimateMs: reviews.ms + fresh.length * LIST_RULES.newMs,
    ahead,
  };
}

export interface Sorting<P extends ListPair> {
  /** For this round. Never a pair and its inverse. */
  chosen: P[];
  /** How many are still to be asked, with these. */
  left: number;
  /** Whether that is enough to offer it. */
  isWorthIt: boolean;
  estimateMs: number;
}

/**
 * A round that finds out which pairs he knows, each asked once. Those are asked that no
 * attempt has said anything about, so he can stop at any time and go on later.
 *
 * A pair and its inverse are never in one round, because the first gives the second away. One
 * of each two comes first, and the others only after all of those, longest ago first. So with
 * many pairs there are hundreds in between.
 */
export function sortingOf<P extends ListPair>({ schedule, pairs, minutes }: Pick<TodayOptions<P>, "schedule" | "pairs" | "minutes">): Sorting<P> {
  const { cards } = schedule;
  const left = pairs.filter(({ case: name }) => !cards.has(name));
  const place = new Map(left.map((pair, i) => [pair.case, i]));
  const askedAt = (pair: P) => cards.get(inverseCase(pair.case))?.lastAt ?? "";
  /** Its inverse is to be asked before it. */
  const isSecond = ({ case: name }: P) => (place.get(inverseCase(name)) ?? Infinity) < place.get(name)!;
  const order = [
    ...left.filter((pair) => askedAt(pair) === "" && !isSecond(pair)),
    ...left.filter((pair) => askedAt(pair) !== "").sort((a, b) => (askedAt(a) < askedAt(b) ? -1 : askedAt(a) > askedAt(b) ? 1 : 0)),
  ];
  const { chosen, ms } = fitting(schedule, order, minutes * 60_000);
  return { chosen, left: left.length, isWorthIt: left.length > LIST_RULES.offerSorting, estimateMs: ms };
}

/** Learned pairs, those most likely forgotten by now first. Those just done come last. */
export function weakestOf<P extends ListPair>({ schedule, pairs, nowMs }: Pick<TodayOptions<P>, "schedule" | "pairs" | "nowMs">): P[] {
  const order = byChance(nowMs);
  return learned(schedule, pairs)
    .sort((a, b) => order(a.card, b.card))
    .map(({ pair }) => pair);
}
