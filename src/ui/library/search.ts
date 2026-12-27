import { schemeName } from "../../algs/lettering";
import { findSticker, stickerName } from "../../algs/stickers";
import type { LetteringScheme, PairList, PairRow, PieceKind } from "../../app/libraryTypes";

const upper = (text: string) => text.toUpperCase();
/** "UBL" and "LUB" are on the same piece. */
const pieceOf = (name: string) => [...name].sort().join("");

/** "lub dbl" becomes "LUB" and "DBL", also if the faces are in another order or the last name is not finished. */
function namesIn(typed: string, kind: PieceKind): string[] {
  const parts = upper(typed).replace(/[\s-]/g, "").match(kind === "edge" ? /..?/g : /..?.?/g) ?? [];
  return parts.map((part) => {
    const found = findSticker(part);
    return found?.kind === kind ? stickerName(found) : part;
  });
}

export interface Found {
  rows: readonly PairRow[];
  /** Why there are none, or null. */
  why: string | null;
}

/** Pairs that start with the letters or sticker names typed so far. */
export function findPairs(list: PairList, kind: PieceKind, lettering: LetteringScheme, typed: string, onlyWithout: boolean): Found {
  const hasNames = schemeName(lettering) === "names";
  const letters = hasNames ? namesIn(typed, kind) : [...typed.replace(/\s/g, "")].map(upper);
  const wanted = letters.join(hasNames ? "-" : "");
  const all = onlyWithout ? list.rows.filter(({ algorithms }) => !algorithms.length) : list.rows;
  if (!letters.length) return { rows: all, why: all.length ? null : "Every pair has an algorithm." };
  const matching = (rows: readonly PairRow[]) => rows.filter((row) => upper(row.letters).startsWith(wanted));
  const rows = matching(all);
  if (rows.length) return { rows, why: null };
  if (matching(list.rows).length) return { rows, why: `Every pair with ${wanted} has an algorithm. Tap All pairs to see them.` };
  return { rows, why: whyNone(list.buffer, kind, lettering, letters, hasNames) };
}

function whyNone(buffer: string, kind: PieceKind, lettering: LetteringScheme, letters: string[], hasNames: boolean): string {
  const [thing, things] = hasNames ? ["sticker", "stickers"] : ["letter", "letters"];
  if (letters.length > 2) return `A pair has two ${things}. Delete the rest.`;
  const names = letters.map((letter) => Object.entries(lettering[kind]).find(([, its]) => upper(its) === letter)?.[0]);
  const unknown = names.indexOf(undefined);
  if (unknown >= 0 && hasNames) return `No ${kind} sticker is called ${letters[unknown]}.`;
  if (unknown >= 0) return `No ${kind} sticker has the letter ${letters[unknown]}. Your letters are under Settings.`;
  const onBuffer = names.findIndex((name) => pieceOf(name!) === pieceOf(buffer));
  if (onBuffer >= 0) return `${letters[onBuffer]} is on your buffer, ${buffer}, so it is in no pair. Type another ${thing}.`;
  return `${letters[0]} and ${letters[1]} are on the same piece, so they make no pair. Type another ${thing}.`;
}
