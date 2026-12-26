/** What was done, seen by the person holding the cube. */
import { ORBIT, stickerGoesTo, type HeldEffect } from "../algs/effect";
import { namePair, type Pair } from "../algs/pairs";
import { stickerName, type PieceKind } from "../algs/stickers";
import type { KPuzzle } from "../cube/state";

/** Pieces are named by one of their stickers, such as "UBL", at their places. */
export type Doing =
  | { kind: "pair"; pair: Pair }
  /** Every piece is back where it was. */
  | { kind: "nothing" }
  /** One 3-cycle that leaves both buffers alone. The first sticker goes to the second, and so on. */
  | { kind: "misses-buffer"; pieces: PieceKind; cycle: [string, string, string] }
  /** Pieces turned over where they are, and nothing else. */
  | { kind: "in-place"; twistedCorners: string[]; flippedEdges: string[] }
  /** How many pieces are not as they were. */
  | { kind: "other"; edges: number; corners: number };

export interface Buffers {
  edgeBuffer: string;
  cornerBuffer: string;
}

export function whatItDoes(cube: KPuzzle, effect: HeldEffect, { edgeBuffer, cornerBuffer }: Buffers): Doing {
  const pair = namePair(cube, effect, edgeBuffer) ?? namePair(cube, effect, cornerBuffer);
  if (pair) return { kind: "pair", pair };

  const changes = (kind: PieceKind) => {
    const { permutation, orientationDelta } = effect.transformationData[ORBIT[kind]];
    const places = permutation.map((_, place) => place);
    const moved = places.filter((place) => permutation[place] !== place);
    const turned = places.filter((place) => permutation[place] === place && orientationDelta[place] !== 0);
    return { kind, moved, turned };
  };
  const [edges, corners] = [changes("edge"), changes("corner")];
  const nameAt = (kind: PieceKind) => (place: number) => stickerName({ kind, place, index: 0 });

  const moved = edges.moved.length + corners.moved.length;
  const turned = edges.turned.length + corners.turned.length;
  if (moved === 0 && turned === 0) return { kind: "nothing" };
  if (moved === 0) {
    return { kind: "in-place", twistedCorners: corners.turned.map(nameAt("corner")), flippedEdges: edges.turned.map(nameAt("edge")) };
  }
  if (moved === 3 && turned === 0) {
    // Fewer than three of a kind cannot make up the three: a lone swap is impossible.
    const { kind, moved: places } = edges.moved.length ? edges : corners;
    const first = { kind, place: places[0], index: 0 };
    const second = stickerGoesTo(effect, first);
    return { kind: "misses-buffer", pieces: kind, cycle: [stickerName(first), stickerName(second), stickerName(stickerGoesTo(effect, second))] };
  }
  return { kind: "other", edges: edges.moved.length + edges.turned.length, corners: corners.moved.length + corners.turned.length };
}
