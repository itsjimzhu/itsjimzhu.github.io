/**
 * Which case comes next. Pure: a `Chooser` never changes, and choosing gives a new one.
 *
 * In order of priority:
 * 1. With `besideInverse`, the inverse of the case just chosen, if it is in the list.
 * 2. A missed case, once `missedAfter` others have come since it was missed.
 * 3. Any other at random, except the last few and missed ones still waiting.
 * To repeat one case, give a list with only that case.
 */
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

export interface ChooseSettings {
  /** How many of the last cases are not chosen again. Fewer if the list is too short for that. */
  avoidRecent: number;
  /** How many other cases come before a missed one returns. `avoidRecent` still applies. */
  missedAfter: number;
  /** Put each case next to its inverse. */
  besideInverse: boolean;
}

export interface Chooser {
  readonly names: readonly string[];
  readonly random: Random;
  /** How many have been chosen. */
  readonly count: number;
  /** The last few chosen, newest last. */
  readonly recent: readonly string[];
  /** Oldest first. `due` is the `count` from which each may return. */
  readonly missed: readonly { name: string; due: number }[];
  /** The inverse to choose next. */
  readonly owed: string | null;
}

export function newChooser(names: readonly string[], random: Random): Chooser {
  return { names: [...new Set(names)], random, count: 0, recent: [], missed: [], owed: null };
}

export function choose(chooser: Chooser, settings: ChooseSettings): { name: string; chooser: Chooser } {
  const { names, count, missed, owed } = chooser;
  const avoid = Math.min(settings.avoidRecent, names.length - 1);
  const recent = avoid > 0 ? chooser.recent.slice(-avoid) : [];
  const due = missed.find((m) => m.due <= count && !recent.includes(m.name));
  let { random } = chooser;
  let name = owed ?? due?.name;
  if (name === undefined) {
    const allowed = names.filter((n) => !recent.includes(n));
    const fresh = allowed.filter((n) => !missed.some((m) => m.name === n));
    const pool = fresh.length > 0 ? fresh : allowed;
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
    missed: missed.filter((m) => m.name !== name),
    owed: settings.besideInverse && owed === null && names.includes(inverse) ? inverse : null,
  };
  return { name, chooser: chosen };
}

/** Say how the case just chosen went. */
export function noteResult(chooser: Chooser, name: string, wasMissed: boolean, settings: ChooseSettings): Chooser {
  const others = chooser.missed.filter((m) => m.name !== name);
  return { ...chooser, missed: wasMissed ? [...others, { name, due: chooser.count + settings.missedAfter }] : others };
}
