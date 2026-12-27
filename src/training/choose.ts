/**
 * Which case comes next. Pure: a `Chooser` never changes, and choosing gives a new one.
 *
 * In order of priority:
 * 1. With `besideInverse`, the inverse of the case just chosen, if it is in the list.
 * 2. A missed case, once `missedAfter` others have come since it was missed. It stays on
 *    the missed list until `forget` says that it was done, however often it is chosen.
 *    If several are due, one of those that have waited longest, at random.
 * 3. Any other at random, except the last few and missed ones still waiting. One of these
 *    also comes after each returning missed case, so that a new list where everything is
 *    missed is still gone through. So with many missed, each can wait longer.
 * Short lists stay random. At most half of the other cases are kept out, and if there are
 * too few for `missedAfter`, a missed case is only twice as likely from then on.
 * To repeat one case, give a list with only that case.
 *
 * A round that ends uses `chooseFrom` instead, which chooses only from what is still left.
 */
import type { TrainerSettings } from "../storage/types";
import { inverseCase } from "./cases";

/** A number from 0 up to but not including 1, and the source of the one after it. Never changes. */
export type Random = () => { value: number; next: Random };

/** Mulberry32. The same seed always gives the same numbers, so note it to replay a session. */
export function seededRandom(seed: number): Random {
  return () => {
    const state = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, next: seededRandom(state) };
  };
}

export type ChooseSettings = Pick<TrainerSettings, "avoidRecent" | "missedAfter" | "besideInverse">;

export interface Chooser {
  readonly names: readonly string[];
  readonly random: Random;
  /** How many have been chosen. */
  readonly count: number;
  /** The last few chosen, newest last. */
  readonly recent: readonly string[];
  /** Oldest first. `due` is the `count` from which each may return. */
  readonly missed: readonly { name: string; due: number }[];
  /** Whether the last one, or the one its inverse followed, was a missed case returning. */
  readonly returned: boolean;
  /** The inverse to choose next. */
  readonly owed: string | null;
}

export function newChooser(names: readonly string[], random: Random): Chooser {
  return { names: [...new Set(names)], random, count: 0, recent: [], missed: [], returned: false, owed: null };
}

/** The most that may be kept out of a short list, so that there is still a choice. */
const half = (names: readonly string[]) => Math.floor((names.length - 1) / 2);

export function choose(chooser: Chooser, settings: ChooseSettings): { name: string; chooser: Chooser } {
  const { names, count, missed, owed } = chooser;
  const avoid = Math.min(settings.avoidRecent, half(names));
  const recent = avoid > 0 ? chooser.recent.slice(-avoid) : [];
  const due = missed.filter((m) => m.due <= count && !recent.includes(m.name)).map((m) => m.name);
  // Too short to wait that many others: the order would be fixed.
  const isShort = settings.missedAfter > half(names);
  let { random, returned } = chooser;
  let name = owed;
  if (name === null) {
    const allowed = names.filter((n) => !recent.includes(n));
    const fresh = allowed.filter((n) => !missed.some((m) => m.name === n));
    returned = !isShort && due.length > 0 && (!chooser.returned || fresh.length === 0);
    const longest = due.slice(0, Math.ceil(due.length / 2));
    const pool = isShort ? [...allowed, ...due] : returned ? longest : fresh.length > 0 ? fresh : allowed;
    const { value, next } = random();
    random = next;
    name = pool[Math.floor(value * pool.length)];
  }
  const inverse = inverseCase(name);
  const chosen: Chooser = {
    names,
    random,
    count: count + 1,
    recent: [...recent, name].slice(-Math.max(settings.avoidRecent, 1)),
    missed,
    returned,
    owed: settings.besideInverse && owed === null && names.includes(inverse) ? inverse : null,
  };
  return { name, chooser: chosen };
}

/** Never within this many cases of its inverse, because the first gives the second away. */
const NEAR = 3;
/** With this few left, one of two inverses comes first, so that they are not the last two. */
const FEW = 8;

/**
 * For a round that ends: one of `left`, which must not be empty. What to keep apart is only
 * given up if every case left breaks it, and then in this order, the last one first:
 * 1. The inverse of one of the last three waits.
 * 2. The case just asked is not asked again at once.
 * 3. A missed case waits for `missedAfter` others.
 * 4. So do the last `avoidRecent`, whatever came of them.
 * Missed cases and others take turns once they may return, as in `choose`.
 */
export function chooseFrom(chooser: Chooser, left: readonly string[], settings: ChooseSettings): { name: string; chooser: Chooser } {
  const { count, recent, missed, owed } = chooser;
  let { random, returned } = chooser;
  let name = owed !== null && left.includes(owed) ? owed : null;
  const isOwed = name !== null;
  if (name === null) {
    const near = new Set(recent.slice(-NEAR).map(inverseCase));
    const lately = settings.avoidRecent > 0 ? recent.slice(-settings.avoidRecent) : [];
    const waits = new Set(missed.filter((m) => m.due > count).map((m) => m.name));
    const cost = (n: string) => (near.has(n) ? 8 : 0) + (n === recent.at(-1) ? 4 : 0) + (waits.has(n) ? 2 : 0) + (lately.includes(n) ? 1 : 0);
    const least = Math.min(...left.map(cost));
    const allowed = left.filter((n) => cost(n) === least);
    const due = missed.filter((m) => allowed.includes(m.name)).map((m) => m.name);
    const fresh = allowed.filter((n) => !due.includes(n));
    returned = due.length > 0 && (!chooser.returned || fresh.length === 0);
    const pool = returned ? due.slice(0, Math.ceil(due.length / 2)) : fresh;
    const twins = left.length <= FEW ? pool.filter((n) => left.includes(inverseCase(n))) : [];
    const from = twins.length > 0 ? twins : pool;
    const { value, next } = random();
    random = next;
    name = from[Math.floor(value * from.length)];
  }
  const inverse = inverseCase(name);
  const chosen: Chooser = {
    ...chooser,
    random,
    count: count + 1,
    recent: [...recent, name].slice(-Math.max(settings.avoidRecent, NEAR)),
    returned,
    owed: settings.besideInverse && !isOwed && left.includes(inverse) ? inverse : null,
  };
  return { name, chooser: chosen };
}

/** Say how the case just chosen went. If it was done, also call `forget` once that is certain. */
export function noteResult(chooser: Chooser, name: string, wasMissed: boolean, settings: ChooseSettings): Chooser {
  const others = chooser.missed.filter((m) => m.name !== name);
  if (!wasMissed && others.length === chooser.missed.length) return chooser;
  // One that was done waits its turn again meanwhile, in case the answer is taken back.
  return { ...chooser, missed: [...others, { name, due: chooser.count + settings.missedAfter }] };
}

/** These were done for certain, so they need not come back sooner. */
export function forget(chooser: Chooser, done: ReadonlySet<string>): Chooser {
  return { ...chooser, missed: chooser.missed.filter(({ name }) => !done.has(name)) };
}
