/** The pairs to browse, and what an algorithm does in the user's letters. */
import { algOutcome } from "../../algs/effect";
import { pairLetters, type Lettering } from "../../algs/lettering";
import { parseAlg } from "../../algs/notation";
import { legalPairs, namePair, type Pair } from "../../algs/pairs";
import { sticker } from "../../algs/stickers";
import type { KPuzzle } from "../../cube/state";
import { byAge } from "../../storage/algorithms";
import { caseOf, pairOf } from "../../storage/cases";
import type { Algorithm } from "../../storage/types";
import type { PairList, PairRow, TextCheck } from "../libraryTypes";

/** The rest of an algorithm never changes. */
const sameAlgorithm = (a: Algorithm, b: Algorithm | undefined) => a.id === b?.id && a.text === b.text && a.isMain === b.isMain && a.source === b.source;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The main one first, then the oldest first. */
const inOrder = (a: Algorithm, b: Algorithm) =>
  Number(b.isMain) - Number(a.isMain) || byAge(a, b);

/** Rows that are the same as in `before` are the same objects, so that only changed ones are drawn again. */
export function pairList(buffer: string, lettering: Lettering, algorithms: readonly Algorithm[], before?: PairList): PairList {
  const { kind } = sticker(buffer);
  const byCase = new Map<string, Algorithm[]>();
  let elsewhere = 0;
  for (const algorithm of algorithms) {
    const pair = pairOf(algorithm.case);
    if (!pair || sticker(pair.buffer).kind !== kind) continue;
    if (pair.buffer !== buffer) elsewhere++;
    else byCase.set(algorithm.case, [...(byCase.get(algorithm.case) ?? []), algorithm]);
  }
  const old = new Map(before?.rows.map((row) => [row.case, row]));
  const rows = legalPairs(buffer).map((pair): PairRow => {
    const name = caseOf(pair);
    const letters = pairLetters(lettering, pair);
    const found = (byCase.get(name) ?? []).sort(inOrder);
    const last = old.get(name);
    if (last?.letters === letters && last.algorithms.length === found.length && found.every((each, i) => sameAlgorithm(each, last.algorithms[i]))) {
      return last;
    }
    return { case: name, letters, first: pair.first, second: pair.second, algorithms: found, main: found.find(({ isMain }) => isMain) ?? null };
  });
  rows.sort((a, b) => compare(a.letters, b.letters));
  return { buffer, rows, without: rows.filter((row) => !row.algorithms.length).length, elsewhere };
}

/** Why an algorithm is wrong for its pair, in letters. `does` is null if it is no pair at all. */
export function wrongPair(lettering: Lettering, wanted: Pair, does: Pair | null): string {
  const pair = pairLetters(lettering, wanted);
  if (!does) return `This does something other than one 3-cycle from ${wanted.buffer}, so it is not ${pair}.`;
  const isInverse = does.first === wanted.second && does.second === wanted.first;
  return `This does ${pairLetters(lettering, does)}, not ${pair}.${isInverse ? " That is the inverse." : ""}`;
}

export function checkText(cube: KPuzzle, lettering: Lettering, name: string, text: string): TextCheck {
  const pair = pairOf(name);
  if (!pair) return { ok: false, message: "This is not a pair." };
  const parsed = parseAlg(text);
  if (!parsed.ok) return { ok: false, message: parsed.problem.message };
  // Tidying adds spaces, and the tidy text is what is saved.
  if (!parseAlg(parsed.alg.text).ok) return { ok: false, message: "This is too long to save." };
  const { effect, endsTurned } = algOutcome(cube, parsed.alg);
  const does = namePair(cube, effect, pair.buffer);
  if (does?.first !== pair.first || does.second !== pair.second) return { ok: false, message: wrongPair(lettering, pair, does) };
  return { ok: true, endsTurned };
}
