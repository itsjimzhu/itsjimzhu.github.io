/** The last choice on the practice page. It is about this browser, so it is not in the database or a backup. */
import { findSticker, stickerName, type PieceKind } from "../../algs/stickers";
import { pairOf } from "../../storage/cases";
import { MINUTES, SIZES, TIME_LIMITS, type Choice, type Options, type Which } from "../practiceTypes";

export const CHOICE_KEY = "smart-cube-trainer:practice";

export interface Remembered {
  choice: Choice;
  options: Options;
}

const USUAL: Remembered = {
  choice: { kind: "corner", which: "today", letters: { corner: [], edge: [] }, picked: { corner: [], edge: [] }, size: 15, minutes: 10 },
  options: { patience: "medium", timeLimitS: null, besideInverse: false, sayPairs: false },
};

const WHICH: readonly Which[] = ["today", "weakest", "all", "letters", "picked", "missed", "slowest"];

type Store = () => Pick<Storage, "getItem" | "setItem">;

const one = <T>(value: unknown, of: readonly T[], otherwise: T): T => (of.includes(value as T) ? (value as T) : otherwise);

function names(value: unknown, isGood: (name: string) => boolean): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((name): name is string => typeof name === "string" && isGood(name)))] : [];
}

const isSticker = (kind: PieceKind) => (name: string) => {
  const found = findSticker(name);
  return found?.kind === kind && stickerName(found) === name;
};
const isCase = (kind: PieceKind) => (name: string) => {
  const pair = pairOf(name);
  return pair !== null && findSticker(pair.buffer)!.kind === kind;
};

/** `store` is a function because a browser can throw as soon as `localStorage` is read. Anything unusable is left out. */
export function readRemembered(store: Store): Remembered {
  let saved: Partial<Record<string, unknown>> & { letters?: Record<string, unknown>; picked?: Record<string, unknown> };
  try {
    saved = Object(JSON.parse(store().getItem(CHOICE_KEY) ?? "{}"));
  } catch {
    return USUAL;
  }
  const { choice, options } = USUAL;
  const [letters, picked] = [Object(saved.letters), Object(saved.picked)];
  return {
    choice: {
      kind: one(saved.kind, ["corner", "edge"], choice.kind),
      // Without minutes it is from before there was "today", which is then shown first, once.
      which: saved.minutes === undefined ? choice.which : one(saved.which, WHICH, choice.which),
      letters: { corner: names(letters.corner, isSticker("corner")), edge: names(letters.edge, isSticker("edge")) },
      picked: { corner: names(picked.corner, isCase("corner")), edge: names(picked.edge, isCase("edge")) },
      size: one(saved.size, SIZES, choice.size),
      minutes: one(saved.minutes, MINUTES, choice.minutes),
    },
    options: {
      patience: one(saved.patience, ["short", "medium", "long"], options.patience),
      timeLimitS: one(saved.timeLimitS, TIME_LIMITS, options.timeLimitS),
      besideInverse: saved.besideInverse === true,
      sayPairs: saved.sayPairs === true,
    },
  };
}

/** If the browser refuses, he only has to choose again next time. */
export function writeRemembered(store: Store, { choice, options }: Remembered): void {
  try {
    store().setItem(CHOICE_KEY, JSON.stringify({ ...choice, ...options }));
  } catch {
    // See above.
  }
}
