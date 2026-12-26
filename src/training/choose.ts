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
