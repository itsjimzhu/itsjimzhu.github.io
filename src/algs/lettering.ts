/** Letters for stickers. Edges and corners are lettered separately, 24 each. */
import { isLegalPair, type Pair } from "./pairs";
import { findSticker, sticker, stickerName, stickerNames, type PieceKind } from "./stickers";

/** Sticker name to letter, as saved in settings. */
export interface LetteringScheme {
  edge: Readonly<Record<string, string>>;
  corner: Readonly<Record<string, string>>;
}

export interface Lettering {
  letterOf(stickerName: string): string;
  /** Null if no sticker of that kind has the letter. Capitals do not matter. */
  stickerFor(kind: PieceKind, letter: string): string | null;
}

export type LetteringProblem =
  | { code: "unknown-sticker"; kind: PieceKind; sticker: string }
  /** The same sticker is listed under two names, such as UBL and ULB. */
  | { code: "repeated-sticker"; kind: PieceKind; sticker: string }
  | { code: "missing-letter"; kind: PieceKind; sticker: string }
  | { code: "not-one-character"; kind: PieceKind; sticker: string; letter: string }
  | { code: "duplicate-letter"; kind: PieceKind; stickers: string[]; letter: string };

export type LetteringResult = { ok: true; lettering: Lettering } | { ok: false; problems: LetteringProblem[] };

const fromList = (names: string) =>
  Object.fromEntries(names.split(" ").map((name, i) => [name, String.fromCharCode(65 + i)]));

/** The scheme in docs/SPEC.md. */
export const DEFAULT_SCHEME: LetteringScheme = {
  edge: fromList("UB UR UF UL FU FR FD FL RU RB RD RF BU BL BD BR LU LF LD LB DF DR DB DL"),
  corner: fromList(
    "UBL UBR UFR UFL FUL FUR FDR FDL RUF RUB RDB RDF BUR BUL BDL BDR LUB LUF LDF LDB DFL DFR DBR DBL",
  ),
};

/** Lists every problem, so a settings screen can show them all at once. */
export function readLettering(scheme: LetteringScheme): LetteringResult {
  const problems: LetteringProblem[] = [];
  const letters = new Map<string, string>();
  const stickers = { edge: new Map<string, string>(), corner: new Map<string, string>() };

  for (const kind of ["edge", "corner"] as const) {
    const given = new Map<string, string>();
    for (const [name, letter] of Object.entries(scheme[kind])) {
      const found = findSticker(name);
      if (found?.kind !== kind) {
        problems.push({ code: "unknown-sticker", kind, sticker: name });
        continue;
      }
      const usual = stickerName(found);
      if (given.has(usual)) problems.push({ code: "repeated-sticker", kind, sticker: usual });
      else given.set(usual, letter.trim());
    }

    const users = new Map<string, string[]>();
    for (const name of stickerNames(kind)) {
      const letter = given.get(name);
      if (!letter) {
        problems.push({ code: "missing-letter", kind, sticker: name });
      } else if ([...letter].length !== 1) {
        problems.push({ code: "not-one-character", kind, sticker: name, letter });
      } else {
        const key = letter.toUpperCase();
        users.set(key, [...(users.get(key) ?? []), name]);
        letters.set(name, letter);
        stickers[kind].set(key, name);
      }
    }
    for (const [letter, names] of users) {
      if (names.length > 1) problems.push({ code: "duplicate-letter", kind, stickers: names, letter });
    }
  }

  if (problems.length) return { ok: false, problems };
  return {
    ok: true,
    lettering: {
      letterOf: (name) => letters.get(stickerName(sticker(name)))!,
      stickerFor: (kind, letter) => stickers[kind].get(letter.trim().toUpperCase()) ?? null,
    },
  };
}

/** The pair's two letters, such as "AB". */
export function pairLetters(lettering: Lettering, { first, second }: Pair): string {
  return lettering.letterOf(first) + lettering.letterOf(second);
}

/** The pair for two letters, or null if a letter is unknown or the pair is not legal for this buffer. */
export function pairFromLetters(lettering: Lettering, buffer: string, letters: string): Pair | null {
  const start = sticker(buffer);
  const names = [...letters].map((letter) => lettering.stickerFor(start.kind, letter));
  if (names.length !== 2 || !names[0] || !names[1]) return null;
  const pair = { buffer: stickerName(start), first: names[0], second: names[1] };
  return isLegalPair(pair) ? pair : null;
}
