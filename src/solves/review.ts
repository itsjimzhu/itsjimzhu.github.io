/**
 * What was done in a solve in a cuber's words, and after a DNF the one change that would have solved it.
 *
 * It supposes that exactly one step was wrong. For each step it works out which effect
 * in its place, or beside it, would have ended with a solved cube. If that is something people do,
 * such as a pair, it is an explanation. The best one leaves a solve whose pairs bring the most
 * pieces home. If several are equally good it does not guess, and says what is left on the cube.
 * It cannot know whether the memo or the execution was wrong.
 */
import { ORBIT, asHeld, effectBetween, stickerGoesTo, type HeldEffect } from "../algs/effect";
import { pairLetters } from "../algs/lettering";
import { namePair, type Pair } from "../algs/pairs";
import { samePiece, sticker, stickerName, type PieceKind } from "../algs/stickers";
import { turnAsHeld } from "../algs/view";
import { FACES, invertMove, type QuarterTurn } from "../cube/moves";
import { applyMove, solvedState, statesEqual, type CubeState, type KPuzzle } from "../cube/state";
import type { SolveKind } from "../storage/types";
import { PAUSE_MS, broughtHome, findPairs, type PairOptions, type SolvePart, type SolveTurns } from "./pairs";

/** Something that people do on purpose. */
interface Step {
  is: "pair" | "parity" | "twist" | "flip";
  /** For parity the corner and the edge that change places with the buffers. Null if others do, and for a twist or a flip. */
  pair: Pair | null;
  /** The pieces of a twist or a flip. */
  places: string[];
}

export interface ReviewedPart extends SolvePart {
  /** Such as "AB", "Parity BA", "Twist UFR, UFL", "Flip UF, UB" or "Other". */
  name: string;
  /** Counts pairs and "Other", from 1. Null for the rest. */
  number: number | null;
  /** In a full solve, on the first part with edges or with corners: the time until the other kind. All of them together are the solve. */
  section: { kind: PieceKind; ms: number } | null;
}

export interface Review {
  parts: ReviewedPart[];
  /** Null if the cube is solved or nothing was done. */
  points: ReviewPoints | null;
}

/** Such as "Mistakes" with "Pair 4: did IL instead of LI", or "Left on the cube" with "3 corners". */
export interface ReviewPoints {
  title: string;
  items: string[];
}

const KINDS = ["corner", "edge"] as const;

export function reviewSolve(cube: KPuzzle, kind: SolveKind, solve: SolveTurns, options: PairOptions): Review {
  const { start, turns } = solve;
  const states = [start];
  for (const turn of turns) states.push(applyMove(states.at(-1)!, turn));
  const between = (a: CubeState, b: CubeState) => asHeld(cube, effectBetween(cube, a, b), options.hold);

  let count = 0;
  const done = findPairs(cube, solve, options).map((part) => {
    const effect = between(states[part.from], states[part.to]);
    const step = stepOf(cube, effect, options);
    const number = !step || step.is === "pair" ? ++count : null;
    return { ...part, step, number, kinds: kindsOf(effect), name: !step ? "Other" : step.is === "pair" ? textOf(step, options) : `${TITLE[step.is]} ${textOf(step, options)}`.trim() };
  });
  const parts = done.map(({ step: _step, kinds: _kinds, ...part }) => ({ ...part, section: null as ReviewedPart["section"] }));
  if (kind === "full") addSections(parts, done.map(({ step, kinds }) => (step?.is === "twist" || step?.is === "flip" ? [] : kinds)));

  const [solved, end] = [solvedState(cube), states.at(-1)!];
  if (turns.length === 0 || statesEqual(end, solved)) return { parts, points: null };

  /** Lower is better, `waste` first. Those with the same `key` say the same. */
  const found: { waste: number; rank: number; key: string; text: string; anywhere?: string }[] = [];
  /** From this state, the turns after `at` would have solved the cube. */
  const wanted = (at: number) => solved.applyTransformation(effectBetween(cube, end, states[at]));
  /** The pieces that the steps did not bring home, if each could bring two. A right solve wastes few, so of several explanations the least wasteful one is most likely what he meant. */
  const wasted = (a: CubeState, b: CubeState) => 2 - Math.min(2, broughtHome(a, b, solved));
  const before = done.map(({ from, to }) => wasted(states[from], states[to]));
  const after = done.map(({ from, to }) => wasted(wanted(from), wanted(to)));
  const sum = (list: number[]) => list.reduce((total, each) => total + each, 0);
  const nameAt = (i: number) => (done[i].number ? `pair ${done[i].number}` : `the ${done[i].step!.is}`);
  /** Supposes that the steps from `i` to `last` were one, and wrong. */
  const replace = (i: number, last: number) => {
    const [from, to] = [done[i].from, done[last].to];
    const { step, name } = i === last ? done[i] : { step: null, name: "" };
    const effect = between(states[from], wanted(to));
    const it = step && step.is !== "pair" ? TITLE[step.is] : capital(nameAt(i));
    const rest = sum(before.slice(0, i)) + sum(after.slice(last + 1));
    const waste = rest + wasted(states[from], wanted(to));
    if (kindsOf(effect).length === 0) {
      const text = step && textOf(step, options);
      found.push({ waste: rest, rank: 2, key: step ? name : it, text: `${it}: ${text ? `${text} was ` : ""}extra` });
      return;
    }
    const need = stepOf(cube, effect, options);
    if (!need || !textOf(need, options)) return;
    const needText = need.is === step?.is || need.is === "pair" ? textOf(need, options) : `${need.is} ${textOf(need, options)}`;
    const did = step && textOf(step, options);
    let text = `${it}: ${did ? `did ${did} instead of` : "should be"} ${needText}`;
    if (!step) text = wrongTurn(states, turns, from, to, wanted(to), it, options) ?? text;
    else if (step.is === need.is && did === needText) text = `${it}: ${needText} went the wrong way`;
    found.push({ waste, rank: step ? distance(step, need) : 1, key: text, text });
  };
  done.forEach(({ step, gapMs }, i) => {
    replace(i, i);
    // Part of an algorithm with a wrong turn can be a pair by itself. Then there is no pause between that and the rest.
    if (i > 0 && gapMs !== null && gapMs < PAUSE_MS && [step, done[i - 1].step].filter((each) => each === null).length === 1) replace(i - 1, i);
  });
  for (let i = 0; i <= done.length; i++) {
    const at = i === 0 ? 0 : done[i - 1].to;
    const effect = between(states[at], wanted(at));
    const need = stepOf(cube, effect, options);
    if (!need || !textOf(need, options)) continue;
    const text = textOf(need, options);
    const waste = sum(before.slice(0, i)) + wasted(states[at], wanted(at)) + sum(after.slice(i));
    if (need.is === "twist" || need.is === "flip") {
      // It could have been done at any time, so only as it is seen at the end.
      if (i === done.length) found.push({ waste, rank: 3, key: text, text: `Missed ${need.is} ${text}` });
      continue;
    }
    // Edges and corners do not disturb each other. So it comes after the last step of its own kind, or before the first.
    const touches = (j: number) => done[j].kinds.some((each) => kindsOf(effect).includes(each));
    const isFirst = !done.slice(0, i).some((_, j) => touches(j));
    if (isFirst ? i < done.length && !touches(i) : !touches(i - 1)) continue;
    const where = i === 0 ? `before ${nameAt(0)}` : `after ${nameAt(i - 1)}`;
    const what = need.is === "pair" ? text : `parity ${text}`;
    found.push({ waste, rank: 3, key: text, text: `${capital(where)}: missed ${what}`, anywhere: `Missed ${what}` });
  }
  const cost = ({ waste, rank }: (typeof found)[number]) => waste * 10 + rank;
  const best = found.filter((each) => cost(each) === Math.min(...found.map(cost)));
  const isClear = new Set(best.map(({ key }) => key)).size === 1;
  if (!isClear) return { parts, points: { title: "Left on the cube", items: leftOf(between(solved, end)) } };
  const { text, anywhere } = best.at(-1)!;
  return { parts, points: { title: "Mistakes", items: [best.length > 1 && anywhere ? anywhere : text] } };
}

const TITLE = { parity: "Parity", twist: "Twist", flip: "Flip" };
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

function textOf(step: Step, { lettering }: PairOptions): string {
  return step.pair ? pairLetters(lettering, step.pair) : step.places.join(", ");
}

/** Which pieces are in another place, and which are only turned in their own. */
function changesOf(effect: HeldEffect, kind: PieceKind) {
  const { permutation, orientationDelta } = effect.transformationData[ORBIT[kind]];
  const places = permutation.map((_, place) => place);
  return {
    moved: places.filter((place) => permutation[place] !== place).length,
    turned: places.filter((place) => permutation[place] === place && orientationDelta[place] !== 0).map((place) => stickerName({ kind, place, index: 0 })),
  };
}

const kindsOf = (effect: HeldEffect): PieceKind[] =>
  KINDS.filter((kind) => {
    const { moved, turned } = changesOf(effect, kind);
    return moved + turned.length > 0;
  });

function stepOf(cube: KPuzzle, effect: HeldEffect, { edgeBuffer, cornerBuffer }: PairOptions): Step | null {
  const [corners, edges] = KINDS.map((kind) => changesOf(effect, kind));
  const [twisted, flipped] = [corners.turned.length, edges.turned.length];
  if (corners.moved === 2 && edges.moved === 2 && twisted + flipped === 0) {
    const [first, second] = [cornerBuffer, edgeBuffer].map((buffer) => stickerGoesTo(effect, sticker(buffer)));
    const hasBuffers = !samePiece(first, sticker(cornerBuffer)) && !samePiece(second, sticker(edgeBuffer));
    return { is: "parity", pair: hasBuffers ? { buffer: cornerBuffer, first: stickerName(first), second: stickerName(second) } : null, places: [] };
  }
  if (corners.moved + edges.moved === 0) {
    if (flipped === 0 && (twisted === 2 || twisted === 3)) return { is: "twist", pair: null, places: corners.turned };
    if (twisted === 0 && (flipped === 2 || flipped === 4)) return { is: "flip", pair: null, places: edges.turned };
  }
  const pair = corners.moved + edges.moved === 3 ? namePair(cube, effect, corners.moved ? cornerBuffer : edgeBuffer) : null;
  return pair && { is: "pair", pair, places: [] };
}

/** The inverse, then one letter different, then the others. */
function distance(did: Step, need: Step): number {
  const [a, b] = [did.pair, need.pair];
  if (did.is !== need.is) return 3;
  if (!a || !b) return did.places.join() === need.places.join() ? 0 : 3;
  if (a.buffer !== b.buffer) return 3;
  if (a.first === b.second && a.second === b.first) return 0;
  return a.first === b.first || a.second === b.second ? 1 : 3;
}

/** The one turn that was missing, doubled or reversed. Null if there is none, or if its name is not certain. */
function wrongTurn(states: CubeState[], turns: readonly QuarterTurn[], from: number, to: number, target: CubeState, where: string, { hold }: PairOptions): string | null {
  // `after[k]`: from this state the turns from `from + k` on lead to the target.
  const after = [target];
  for (let i = to - 1; i >= from; i--) after.unshift(applyMove(after[0], invertMove(turns[i])));
  const found = new Set<string | null>();
  const add = (at: number, instead: QuarterTurn[], next: number, text: string) => {
    // After a slice he calls the faces by other names than the cube does.
    const upTo = [...turns.slice(from, at), ...instead, ...turns.slice(next, next + 1)];
    const isSlice = upTo.some((turn, i) => i > 0 && FACES.indexOf(turn[0] as "U") % 3 === FACES.indexOf(upTo[i - 1][0] as "U") % 3 && turn[0] !== upTo[i - 1][0]);
    found.add(isSlice ? null : `${where}: ${text}`);
  };
  const seen = (turn: QuarterTurn) => turnAsHeld(turn, hold);
  for (let i = from; i <= to; i++) {
    for (const turn of FACES.flatMap((face): QuarterTurn[] => [face, `${face}'`])) {
      // One that only takes back the turn beside it is that turn too many.
      const isBack = [turns[i - 1], turns[i]].includes(invertMove(turn) as QuarterTurn);
      if (!isBack && statesEqual(applyMove(states[i], turn), after[i - from])) add(i, [turn], i, `missed turn ${seen(turn)}`);
    }
    if (i === to) break;
    const back = invertMove(turns[i]) as QuarterTurn;
    if (statesEqual(states[i], after[i - from + 1])) add(i, [], i + 1, `extra turn ${seen(turns[i])}`);
    if (statesEqual(applyMove(states[i], back), after[i - from + 1])) add(i, [back], i + 1, `turned ${seen(turns[i])} instead of ${seen(back)}`);
  }
  return found.size === 1 ? [...found][0] : null;
}

/** "3 corners", "2 flipped edges: UF, UB". */
function leftOf(effect: HeldEffect): string[] {
  return KINDS.flatMap((kind) => {
    const { moved, turned } = changesOf(effect, kind);
    const many = (n: number, word: string) => `${n} ${word}${kind}${n === 1 ? "" : "s"}`;
    const places = turned.length > 4 ? "" : `: ${turned.join(", ")}`;
    return [...(moved ? [many(moved, "")] : []), ...(turned.length ? [many(turned.length, kind === "edge" ? "flipped " : "twisted ") + places] : [])];
  });
}

/** Parity, a twist and a flip belong to the section that they are in. A twist or a flip has no kinds here, so that a late one starts no second section. */
function addSections(parts: ReviewedPart[], kinds: PieceKind[][]): void {
  let section: ReviewedPart["section"] = null;
  parts.forEach((part, i) => {
    const kind = (section ? [kinds[i]] : kinds.slice(i)).find((each) => each.length === 1)?.[0];
    if (kind && kind !== section?.kind) part.section = section = { kind, ms: 0 };
    if (section) section.ms += (part.gapMs ?? 0) + (part.turningMs ?? 0);
  });
}
