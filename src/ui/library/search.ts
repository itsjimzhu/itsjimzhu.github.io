import type { LetteringScheme, PairList, PairRow, PieceKind } from "../../app/libraryTypes";

const upper = (text: string) => text.toUpperCase();
/** "UBL" and "LUB" are on the same piece. */
const pieceOf = (name: string) => [...name].sort().join("");

export interface Found {
  rows: readonly PairRow[];
  /** Why there are none, or null. */
  why: string | null;
}

/** Pairs that start with the letters typed so far. */
export function findPairs(list: PairList, kind: PieceKind, lettering: LetteringScheme, typed: string, onlyWithout: boolean): Found {
  const letters = [...typed.replace(/\s/g, "")].map(upper);
  const all = onlyWithout ? list.rows.filter(({ algorithms }) => !algorithms.length) : list.rows;
  if (!letters.length) return { rows: all, why: all.length ? null : "Every pair has an algorithm." };
  const matching = (rows: readonly PairRow[]) => rows.filter((row) => upper(row.letters).startsWith(letters.join("")));
  const rows = matching(all);
  if (rows.length) return { rows, why: null };
  if (matching(list.rows).length) return { rows, why: `Every pair with ${letters.join("")} has an algorithm. Tap All pairs to see them.` };
  return { rows, why: whyNone(list.buffer, kind, lettering, letters) };
}

function whyNone(buffer: string, kind: PieceKind, lettering: LetteringScheme, letters: string[]): string {
  if (letters.length > 2) return "A pair has two letters. Delete the rest.";
  const names = letters.map((letter) => Object.entries(lettering[kind]).find(([, its]) => upper(its) === letter)?.[0]);
  const unknown = names.indexOf(undefined);
  if (unknown >= 0) return `No ${kind} sticker has the letter ${letters[unknown]}. Your letters are under Settings.`;
  const onBuffer = names.findIndex((name) => pieceOf(name!) === pieceOf(buffer));
  if (onBuffer >= 0) return `${letters[onBuffer]} is on your buffer, ${buffer}, so it is in no pair. Type another letter.`;
  return `${letters[0]} and ${letters[1]} are on the same piece, so they make no pair. Type another letter.`;
}
