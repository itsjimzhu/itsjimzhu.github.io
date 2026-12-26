/** Cases as text: "UFR>UBL>FDR" is the cycle from the buffer UFR to UBL to FDR. */
import { isLegalPair, type Pair } from "../algs/pairs";
import { findSticker, sticker, stickerName } from "../algs/stickers";

const usualName = (name: string) => stickerName(sticker(name));

/** Throws if a sticker does not exist. */
export function caseOf({ buffer, first, second }: Pair): string {
  return [buffer, first, second].map(usualName).join(">");
}

/** Null unless it is a legal pair written exactly as `caseOf` does, so equal cases are equal text. */
export function pairOf(text: string): Pair | null {
  const names = text.split(">");
  if (names.length !== 3 || !names.every((name) => findSticker(name) && usualName(name) === name)) return null;
  const pair = { buffer: names[0], first: names[1], second: names[2] };
  return isLegalPair(pair) ? pair : null;
}
