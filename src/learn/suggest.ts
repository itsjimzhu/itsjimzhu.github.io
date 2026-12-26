/**
 * Notation to suggest for what was done, up to three, best first. Each one is read back
 * and does the same with the same face turns.
 *
 * - The text of a saved algorithm with the same turns, if there is one.
 * - Otherwise commutators, from brackets.ts. One with wide moves is never the first.
 * - If there are none, the plain face turns.
 */
import { sticker } from "../algs/stickers";
import type { KPuzzle } from "../cube/state";
import type { QuarterTurn } from "../cube/moves";
import { findBrackets, type Bracket } from "./brackets";
import { checkNotation, type Offer } from "./review";

export const MAX_SUGGESTIONS = 3;

export interface Suggestion {
  text: string;
  source: "saved" | "bracket" | "turns";
  /** It has wide moves in it. */
  wide: boolean;
  /** It leaves the whole cube turned: warn about it. Only a saved one can. */
  endsTurned: boolean;
}

export interface Suggestions {
  list: Suggestion[];
  /** False if the time ran out first, so there may be better ones. */
  finished: boolean;
}

export interface SearchOptions {
  /** Aborting stops the search, which then gives null. */
  signal?: AbortSignal;
  /** Working time without a pause. */
  sliceMs?: number;
  /** Working time in all, without the pauses. The best found by then are given. */
  limitMs?: number;
  /** Both can be replaced in tests. */
  now?: () => number;
  pause?: () => Promise<void>;
}

/** Well under the 50 ms that a page can be held without it being noticed, even on a slow phone. */
export const SLICE_MS = 12;
export const LIMIT_MS = 3000;

/** One with wide moves is worth showing only if it is not much more complicated than the best. */
const WIDE_WITHIN = 2.5;

/** Turns by place, with two the same written as a half turn. */
export function writeTurns(turns: readonly QuarterTurn[]): string {
  const written: string[] = [];
  for (let i = 0; i < turns.length; i++) {
    if (turns[i] === turns[i + 1]) written.push(`${turns[i++][0]}2`);
    else written.push(turns[i]);
  }
  return written.join(" ");
}

/** Does not hold the page: it pauses after every `sliceMs`. Null if it was stopped. */
export async function suggestNotation(cube: KPuzzle, offer: Offer, options: SearchOptions = {}): Promise<Suggestions | null> {
  const {
    signal,
    sliceMs = SLICE_MS,
    limitMs = LIMIT_MS,
    now = () => performance.now(),
    pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  } = options;
  const { performed, sameTurns } = offer;
  const checked = (text: string, source: Suggestion["source"], wide: boolean): Suggestion | null => {
    const check = checkNotation(cube, text, performed);
    return check.ok && check.asPerformed ? { text: check.text, source, wide, endsTurned: check.endsTurned } : null;
  };

  if (signal?.aborted) return null;
  const saved = new Map<string, Suggestion>();
  for (const { text } of sameTurns) {
    const suggestion = text === null || saved.size === MAX_SUGGESTIONS ? null : checked(text, "saved", false);
    if (suggestion) saved.set(suggestion.text, { ...suggestion, wide: /[urfdlb]/.test(suggestion.text) || /[A-Z]w/.test(suggestion.text) });
  }
  if (saved.size > 0) return { list: [...saved.values()], finished: true };

  const found = new Map<string, Bracket>();
  const search = findBrackets(performed.word, sticker(offer.pair.buffer).kind, found);
  let finished = false;
  for (let worked = 0; !finished && worked < limitMs; ) {
    const began = now();
    let slice = 0;
    while (!finished && slice < Math.min(sliceMs, limitMs - worked)) {
      finished = search.next().done === true;
      slice = now() - began;
    }
    worked += slice;
    if (!finished) await pause();
    if (signal?.aborted) return null;
  }

  const brackets = [...found.values()].sort((a, b) => a.cost - b.cost || Number(a.wide) - Number(b.wide));
  const best = brackets.find(({ wide }) => !wide);
  const list: Suggestion[] = [];
  const add = (suggestion: Suggestion | null) => {
    if (suggestion && list.length < MAX_SUGGESTIONS) list.push(suggestion);
  };
  if (best) add(checked(best.text, "bracket", false));
  if (list.length === 0) add(checked(writeTurns(performed.turns), "turns", false));
  const widest = brackets.find(({ wide, cost }) => wide && cost <= brackets[0].cost + WIDE_WITHIN);
  for (const bracket of brackets) {
    if (list.length === MAX_SUGGESTIONS - (widest ? 1 : 0)) break;
    if (bracket !== best && !bracket.wide) add(checked(bracket.text, "bracket", false));
  }
  if (widest) add(checked(widest.text, "bracket", true));
  return { list, finished };
}
