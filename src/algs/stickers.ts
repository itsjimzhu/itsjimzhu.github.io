/**
 * Sticker names. "UBL" is the U sticker of the corner at U, B and L: its own face
 * comes first. The order of the other two does not matter when reading, so "ULB" is
 * the same sticker. Names are written with U/D before F/B before L/R, as in the spec.
 */
import { CORNER_FACELETS, EDGE_FACELETS } from "../cube/facelets";
import { FACES } from "../cube/moves";

export type PieceKind = "edge" | "corner";

export interface Sticker {
  kind: PieceKind;
  /** Index into `EDGE_FACELETS` or `CORNER_FACELETS`. */
  place: number;
  /** Which of that place's facelets. */
  index: number;
}

const PLACES = { edge: EDGE_FACELETS, corner: CORNER_FACELETS };

function nameAt(place: readonly number[], index: number): string {
  const faces = place.map((facelet) => FACES[Math.floor(facelet / 9)]);
  const others = faces.filter((_, i) => i !== index);
  return faces[index] + others.sort((a, b) => "UDFBLR".indexOf(a) - "UDFBLR".indexOf(b)).join("");
}

const BY_NAME = new Map<string, Sticker>();
for (const kind of ["edge", "corner"] as const) {
  PLACES[kind].forEach((facelets, place) => {
    facelets.forEach((_, index) => {
      const name = nameAt(facelets, index);
      BY_NAME.set(name, { kind, place, index });
      BY_NAME.set(name[0] + [...name.slice(1)].reverse().join(""), { kind, place, index });
    });
  });
}

/** Null if there is no such sticker. */
export function findSticker(name: string): Sticker | null {
  return BY_NAME.get(name) ?? null;
}

/** Throws if there is no such sticker. Use `findSticker` for anything a person typed. */
export function sticker(name: string): Sticker {
  const found = findSticker(name);
  if (!found) throw new Error(`No such sticker: ${name}`);
  return found;
}

export function stickerName({ kind, place, index }: Sticker): string {
  return nameAt(PLACES[kind][place], index);
}

export function samePiece(a: Sticker, b: Sticker): boolean {
  return a.kind === b.kind && a.place === b.place;
}

/** The names of all 24 stickers of a kind. */
export function stickerNames(kind: PieceKind): string[] {
  return PLACES[kind].flatMap((facelets) => facelets.map((_, index) => nameAt(facelets, index)));
}

/** How many stickers each piece has. */
export const stickersPer = (kind: PieceKind): number => PLACES[kind][0].length;
