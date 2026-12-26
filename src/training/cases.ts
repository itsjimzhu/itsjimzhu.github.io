/** Cases as text: "UFR>UBL>FDR" is the cycle from the buffer UFR to UBL to FDR. Never letters. */
import type { Pair } from "../algs/pairs";
import { sticker, stickerName } from "../algs/stickers";

/** Always the usual sticker names, so equal cases are equal text. Throws if a sticker does not exist. */
export function caseName({ buffer, first, second }: Pair): string {
  return [buffer, first, second].map((name) => stickerName(sticker(name))).join(">");
}

/** Only for names made by `caseName`. */
export function pairOfCase(name: string): Pair {
  const [buffer, first, second] = name.split(">");
  return { buffer, first, second };
}

export function inverseCase(name: string): string {
  const { buffer, first, second } = pairOfCase(name);
  return caseName({ buffer, first: second, second: first });
}
