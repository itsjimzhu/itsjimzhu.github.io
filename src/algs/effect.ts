/**
 * What an algorithm does to the pieces, relative to the centres.
 *
 * There are two points of view, and the types keep them apart:
 * - `HeldEffect`: by position, as the person sees it. "UFR" is the corner at the top,
 *   front and right in their hands. Algorithms and letter pairs are written this way.
 * - `CubeEffect`: by colour, as the cube reports it, whatever way it is held.
 *
 * Only `asReported` and `asHeld` convert between them, and both need the hold.
 *
 * Cube states are by colour. So `state.applyTransformation` takes a `CubeEffect`, and a
 * `HeldEffect` does not compile there: it is not a `KTransformation` to TypeScript,
 * though it is one when running. Do not cast it. Use `asReported` or `pairTarget`.
 *
 * Composition is as in src/cube/state.ts. In a transformation, place q receives the
 * piece from `permutation[q]`, turned by `orientationDelta[q]`.
 */
import { Move } from "cubing/alg";
import { KTransformation, type KPuzzle } from "cubing/kpuzzle";
import type { CubeState } from "../cube/state";
import { ROTATION_ALGS, rotationAlg, type Hold } from "./hold";
import type { AlgMove, ParsedAlg } from "./notation";
import { stickersPer, type Sticker } from "./stickers";

declare const view: unique symbol;
export type HeldEffect = Pick<KTransformation, "transformationData"> & { readonly [view]: "held" };
export type CubeEffect = KTransformation & { readonly [view]: "cube" };
export type Effect = HeldEffect | CubeEffect;

export const ORBIT = { edge: "EDGES", corner: "CORNERS" } as const;

/** The only place that looks behind `HeldEffect`. */
const raw = (effect: Effect) => effect as unknown as KTransformation;
const held = (t: KTransformation) => t as unknown as HeldEffect;

const centresOf = (t: KTransformation) => t.transformationData.CENTERS.permutation;

const rotationCache = new WeakMap<KPuzzle, KTransformation[]>();
function rotations(cube: KPuzzle): KTransformation[] {
  let found = rotationCache.get(cube);
  if (!found) {
    found = ROTATION_ALGS.map((alg) => cube.algToTransformation(alg));
    rotationCache.set(cube, found);
  }
  return found;
}

/** Each different move, kept because looking it up is slower than applying it. At most 72. */
const moveCache = new WeakMap<KPuzzle, Map<string, KTransformation>>();
function moveEffect(cube: KPuzzle, { family, amount }: AlgMove): KTransformation {
  let known = moveCache.get(cube);
  if (!known) moveCache.set(cube, (known = new Map()));
  const key = family + amount;
  let found = known.get(key);
  if (!found) known.set(key, (found = cube.moveToTransformation(new Move(family, amount))));
  return found;
}

/** Follows T with the one whole-cube rotation that puts the centres back. */
function fixCentres(cube: KPuzzle, t: KTransformation): KTransformation {
  for (const rotation of rotations(cube)) {
    // Checking the centres first saves working out 24 whole transformations.
    if (centresOf(rotation).every((from, place) => centresOf(t)[from] === place)) return t.applyTransformation(rotation);
  }
  throw new Error("No rotation puts the centres back.");
}

export interface AlgOutcome {
  effect: HeldEffect;
  /** True if the cube ends in another hold, as after `x` or `M`. The effect leaves this out. */
  endsTurned: boolean;
}

/** What the algorithm does, and whether it leaves the whole cube turned. */
export function algOutcome(cube: KPuzzle, alg: ParsedAlg): AlgOutcome {
  const total = alg.moves.reduce(
    (t, move) => t.applyTransformation(moveEffect(cube, move)),
    cube.identityTransformation(),
  );
  return { effect: held(fixCentres(cube, total)), endsTurned: centresOf(total).some((from, place) => from !== place) };
}

/** What the algorithm does, seen by the person doing it. The same in every hold. */
export function algEffect(cube: KPuzzle, alg: ParsedAlg): HeldEffect {
  return algOutcome(cube, alg).effect;
}

/** A state as the transformation that reaches it from solved. */
function fromSolved(cube: KPuzzle, { patternData }: CubeState): KTransformation {
  if (patternData.CENTERS.pieces.some((piece, place) => piece !== place)) {
    throw new Error("This state has moved centres, so it is not in the centre-relative frame.");
  }
  const orbit = ({ pieces, orientation }: { pieces: number[]; orientation: number[] }) => ({
    permutation: [...pieces],
    orientationDelta: [...orientation],
  });
  return new KTransformation(cube, {
    EDGES: orbit(patternData.EDGES),
    CORNERS: orbit(patternData.CORNERS),
    CENTERS: cube.identityTransformation().transformationData.CENTERS,
  });
}

/** What was done to get from one state to another. */
export function effectBetween(cube: KPuzzle, start: CubeState, end: CubeState): CubeEffect {
  return fromSolved(cube, start).invert().applyTransformation(fromSolved(cube, end)) as CubeEffect;
}

/** What the cube reports when this is done in the given hold. */
export function asReported(cube: KPuzzle, effect: HeldEffect, hold: Hold): CubeEffect {
  const r = cube.algToTransformation(rotationAlg(hold));
  return r.applyTransformation(raw(effect)).applyTransformation(r.invert()) as CubeEffect;
}

/** What the person holding the cube this way sees, given what the cube reported. */
export function asHeld(cube: KPuzzle, effect: CubeEffect, hold: Hold): HeldEffect {
  const r = cube.algToTransformation(rotationAlg(hold));
  return held(r.invert().applyTransformation(effect).applyTransformation(r));
}

/** Compares edges and corners exactly. Centre twist cannot be seen, so it is ignored. */
export function sameEffect<E extends Effect>(a: E, b: E): boolean {
  return Object.values(ORBIT).every((orbit) => {
    const [x, y] = [a.transformationData[orbit], b.transformationData[orbit]];
    return x.permutation.every(
      (from, place) => from === y.permutation[place] && x.orientationDelta[place] === y.orientationDelta[place],
    );
  });
}

export function invertEffect<E extends Effect>(effect: E): E {
  return raw(effect).invert() as unknown as E;
}

/** Where a sticker ends up. */
export function stickerGoesTo(effect: Effect, { kind, place, index }: Sticker): Sticker {
  const { permutation, orientationDelta } = effect.transformationData[ORBIT[kind]];
  const to = permutation.indexOf(place);
  return { kind, place: to, index: (index + orientationDelta[to]) % stickersPer(kind) };
}
