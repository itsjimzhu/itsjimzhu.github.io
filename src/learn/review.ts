/**
 * From the turns taken down to what is saved.
 *
 *     const review = reviewTake(cube, take, { hold, edgeBuffer, cornerBuffer }, saved);
 *     if (review.offer) await addAlgorithm(db, cube, toSave(cube, review.offer, text));
 *
 * Only a pair has an offer, so nothing else can be saved. The turns are saved exactly as
 * the cube reported them. Notation is only added, and `toSave` refuses any that does
 * something else.
 */
import { algOutcome, asHeld, effectBetween, sameEffect, type HeldEffect } from "../algs/effect";
import { toFaceTurns } from "../algs/faceTurns";
import type { Hold } from "../algs/hold";
import { parseAlg } from "../algs/notation";
import type { Pair } from "../algs/pairs";
import type { QuarterTurn } from "../cube/moves";
import type { KPuzzle } from "../cube/state";
import { timeMoves, type Timing } from "../training/timing";
import { whatItDoes, type Buffers, type Doing } from "./doing";
import type { Take } from "./taking";
import { heldTurns, quarterTurns, sameWord, wordOf, type Word } from "./words";

/** A guess: the clocks may differ by this much before the times count as uncertain. */
export const CLOCK_TOLERANCE_MS = 250;

/** The user's settings. The hold is the one he had when he started. */
export interface TakeSettings extends Buffers {
  hold: Hold;
}

/** What this needs of a saved algorithm. An `Algorithm` from src/storage/ fits. */
export interface SavedAlgorithm {
  id: string;
  case: string;
  text: string | null;
  faceTurns: QuarterTurn[] | null;
  hold: Hold | null;
  isMain: boolean;
}

/** What was done, in the hold it was done in. */
export interface Performed {
  effect: HeldEffect;
  hold: Hold;
  /** By place, in the order they were done, with nothing left out. */
  turns: QuarterTurn[];
  /** The same without turns that cancel out, for comparing. */
  word: Word;
}

export interface Offer {
  pair: Pair;
  /** Such as "UFR>UBL>FDR". */
  case: string;
  performed: Performed;
  /** These four are saved as they are. */
  faceTurns: QuarterTurn[];
  turnMs: (number | null)[];
  turnTiming: Timing | null;
  hold: Hold;
  /**
   * How many of the quarter turns could be left out, because they cancel others. Suggest
   * doing it again without them, but a proper algorithm can have some: M then R' may be
   * reported as R L' R'.
   */
  cancelling: number;
  /** Saved algorithms for this case. */
  saved: SavedAlgorithm[];
  /** Those of them with the same turns, the main one first. See `sameTurns`. */
  sameTurns: SavedAlgorithm[];
}

export interface Review {
  does: Doing;
  /** Null unless it does a pair. */
  offer: Offer | null;
}

/** The form that `addAlgorithm` in src/storage/ takes. */
export interface AlgorithmToSave {
  source: "cube";
  case: string;
  text: string | null;
  faceTurns: QuarterTurn[];
  turnMs: (number | null)[];
  turnTiming: Timing | null;
  hold: Hold;
}

const caseName = ({ buffer, first, second }: Pair) => `${buffer}>${first}>${second}`;

/** Throws if the hold is not possible or a buffer is not a sticker. */
export function reviewTake(cube: KPuzzle, take: Take, settings: TakeSettings, saved: readonly SavedAlgorithm[]): Review {
  const hold = { ...settings.hold };
  const effect = asHeld(cube, effectBetween(cube, take.start, take.end), hold);
  const does = whatItDoes(cube, effect, settings);
  if (does.kind !== "pair") return { does, offer: null };

  const faceTurns = take.moves.map(({ move }) => move);
  const turns = heldTurns(faceTurns, hold);
  const performed: Performed = { effect, hold, turns, word: wordOf(turns) };
  const { moveMs, moveTiming } = timeMoves(take.moves, CLOCK_TOLERANCE_MS);
  const name = caseName(does.pair);
  const others = saved.filter((algorithm) => algorithm.case === name);
  const offer: Offer = {
    pair: does.pair,
    case: name,
    performed,
    faceTurns,
    turnMs: moveMs,
    turnTiming: moveTiming,
    hold,
    cancelling: turns.length - quarterTurns(performed.word),
    saved: others,
    sameTurns: others.filter((algorithm) => sameTurns(algorithm, performed)).sort((a, b) => Number(b.isMain) - Number(a.isMain)),
  };
  return { does, offer };
}

/** The turns that a notation stands for, by place. Null if it cannot be read. */
function wordOfText(text: string, hold: Hold): Word | null {
  const parsed = parseAlg(text);
  return parsed.ok ? wordOf(heldTurns(toFaceTurns(parsed.alg, hold).moves.flat(), hold)) : null;
}

/**
 * Whether a saved algorithm has the same face turns, as seen by the person, so in another
 * hold too. The halves of a slice may come in either order, a half turn may go either way,
 * and turns that cancel out do not count. One from the cube is compared by what was done.
 */
export function sameTurns({ faceTurns, hold, text }: SavedAlgorithm, { word, hold: heldNow }: Performed): boolean {
  if (faceTurns && hold) return sameWord(wordOf(heldTurns(faceTurns, hold)), word);
  const spelled = text === null ? null : wordOfText(text, heldNow);
  return spelled !== null && sameWord(spelled, word);
}

export type NotationCheck =
  | {
      ok: true;
      /** The tidy form. */
      text: string;
      /** It stands for the same face turns, not only the same effect. See `sameTurns`. */
      asPerformed: boolean;
      /** It leaves the whole cube turned. Warn about it: the next pair is misjudged unless he turns back. */
      endsTurned: boolean;
    }
  | { ok: false; reason: "unreadable" | "other-effect"; message: string };

/** Checks notation that he typed, or that is about to be suggested. Never throws. */
export function checkNotation(cube: KPuzzle, source: string, { effect, hold, word }: Performed): NotationCheck {
  const parsed = parseAlg(source);
  if (!parsed.ok) return { ok: false, reason: "unreadable", message: parsed.problem.message };
  const { text } = parsed.alg;
  // Tidying adds spaces, and storage refuses what could not be read again.
  if (!parseAlg(text).ok) return { ok: false, reason: "unreadable", message: "This is too long to save." };
  const outcome = algOutcome(cube, parsed.alg);
  if (!sameEffect(outcome.effect, effect)) {
    return { ok: false, reason: "other-effect", message: "This does something other than what was done on the cube." };
  }
  return { ok: true, text, asPerformed: sameWord(wordOfText(text, hold)!, word), endsTurned: outcome.endsTurned };
}

/** Throws if the notation does something else, so check typed text with `checkNotation` first. */
export function toSave(cube: KPuzzle, offer: Offer, text: string | null): AlgorithmToSave {
  const checked = text === null ? null : checkNotation(cube, text, offer.performed);
  if (checked && !checked.ok) throw new Error(checked.message);
  const { case: name, faceTurns, turnMs, turnTiming, hold } = offer;
  return { source: "cube", case: name, text: checked?.text ?? null, faceTurns: [...faceTurns], turnMs: [...turnMs], turnTiming, hold: { ...hold } };
}
