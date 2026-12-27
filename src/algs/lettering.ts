/** Letters for stickers. Edges and corners are lettered separately, 24 each. */
import { isLegalPair, type Pair } from "./pairs";
import { findSticker, sticker, stickerName, stickerNames, type PieceKind } from "./stickers";

/** Sticker name to letter, as saved in settings. */
export interface LetteringScheme {
  edge: Readonly<Record<string, string>>;
  corner: Readonly<Record<string, string>>;
}

export interface Lettering {
  /** With sticker names instead of letters, the name itself. */
  letterOf(stickerName: string): string;
  /** Null if no sticker of that kind has the letter. Capitals do not matter. */
  stickerFor(kind: PieceKind, letter: string): string | null;
  /** Pairs are shown as "UBL-DBL", not as "AX". */
  hasNames: boolean;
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

/** The owner's scheme, as in docs/SPEC.md. By face: U F R B L D. */
export const DEFAULT_SCHEME: LetteringScheme = {
  edge: fromList("UB UR UF UL FU FR FD FL RU RB RD RF BU BL BD BR LU LF LD LB DF DR DB DL"),
  corner: fromList(
    "UBL UBR UFR UFL FUL FUR FDR FDL RUF RUB RDB RDF BUR BUL BDL BDR LUB LUF LDF LDB DFL DFR DBR DBL",
  ),
};

/** https://www.speedsolving.com/wiki/index.php/Speffz. By face: U L F R B D. */
const SPEFFZ: LetteringScheme = {
  edge: fromList("UB UR UF UL LU LF LD LB FU FR FD FL RU RB RD RF BU BL BD BR DF DR DB DL"),
  corner: fromList(
    "UBL UBR UFR UFL LUB LUF LDF LDB FUL FUR FDR FDL RUF RUB RDB RDF BUR BUL BDL BDR DFL DFR DBR DBL",
  ),
};

const named = (letters: Readonly<Record<string, string>>) => Object.fromEntries(Object.keys(letters).map((name) => [name, name]));

/** The ready ones. With "names" each sticker's name takes the place of its letter, so it is saved like any other scheme. */
export const SCHEMES = {
  speffz: SPEFFZ,
  usual: DEFAULT_SCHEME,
  names: { edge: named(DEFAULT_SCHEME.edge), corner: named(DEFAULT_SCHEME.corner) },
} satisfies Record<string, LetteringScheme>;

export type SchemeName = keyof typeof SCHEMES;

/** Null if it is none of the ready ones. */
export function schemeName(scheme: LetteringScheme): SchemeName | null {
  const isSame = (other: LetteringScheme) =>
    (["edge", "corner"] as const).every((kind) => Object.entries(other[kind]).every(([name, letter]) => scheme[kind][name] === letter));
  return (Object.keys(SCHEMES) as SchemeName[]).find((name) => isSame(SCHEMES[name])) ?? null;
}

/** Lists every problem, so a settings screen can show them all at once. */
export function readLettering(scheme: LetteringScheme): LetteringResult {
  const problems: LetteringProblem[] = [];
  const letters = new Map<string, string>();
  const stickers = { edge: new Map<string, string>(), corner: new Map<string, string>() };
  const hasNames = schemeName(scheme) === "names";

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
      } else if ([...letter].length !== 1 && !hasNames) {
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
      hasNames,
    },
  };
}

/** The pair's two letters, such as "AB", or its two names, such as "UBL-UBR". */
export function pairLetters({ letterOf, hasNames }: Lettering, { first, second }: Pair): string {
  return [letterOf(first), letterOf(second)].join(hasNames ? "-" : "");
}

/** The pair for two letters, or null if a letter is unknown or the pair is not legal for this buffer. */
export function pairFromLetters(lettering: Lettering, buffer: string, letters: string): Pair | null {
  const start = sticker(buffer);
  const names = [...letters].map((letter) => lettering.stickerFor(start.kind, letter));
  if (names.length !== 2 || !names[0] || !names[1]) return null;
  const pair = { buffer: stickerName(start), first: names[0], second: names[1] };
  return isLegalPair(pair) ? pair : null;
}
