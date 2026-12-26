/**
 * Reading algorithm notation: outer turns, wide moves (r or Rw), slices, rotations,
 * [A, B], [A: B] and (A)2.
 *
 * Everything is checked before `cubing` sees it. `cubing` reads UD' as one unknown
 * move, and expanding a huge repeat count would freeze the page.
 */
import { Alg } from "cubing/alg";

export const MAX_ALG_LENGTH = 1000;
export const MAX_DEPTH = 20;
export const MAX_REPEATS = 200;
/** Moves once written out in full. */
export const MAX_MOVES = 500;

export interface AlgMove {
  /** One of URFDLB urfdlb MES xyz. Wide moves are lower case, however they were written. */
  family: string;
  /** 1 or 2 quarter turns, negative for anticlockwise. R2' is -2. */
  amount: number;
}

export interface ParsedAlg {
  /** The algorithm with tidy spacing and plain apostrophes, but otherwise as written. */
  text: string;
  /** Every move in order, with brackets and repeats written out. Never empty. */
  moves: readonly AlgMove[];
}

export type NotationProblemCode =
  | "empty"
  | "too-long"
  | "too-deep"
  | "too-many-repeats"
  | "too-many-moves"
  | "unknown-move"
  | "bracket"
  | "repeat"
  /** Passed our checks, but could not be worked out. A bug here, not a mistake in the text. */
  | "unexpected";

export interface NotationProblem {
  code: NotationProblemCode;
  /** Plain English, suitable for showing next to the algorithm. */
  message: string;
}

/** For an error nobody foresaw, so that one algorithm cannot stop everything else. */
export const UNEXPECTED_PROBLEM: NotationProblem = {
  code: "unexpected",
  message: "This app could not work this algorithm out.",
};

export type AlgResult = { ok: true; alg: ParsedAlg } | { ok: false; problem: NotationProblem };

class Unreadable extends Error {
  readonly code: NotationProblemCode;
  constructor(code: NotationProblemCode, message: string) {
    super(message);
    this.code = code;
  }
}

const APOSTROPHES = /[\u2018\u2019\u02BC\u2032\u0060\u00B4]/g;
const MOVE = /[URFDLB]w?2?'?|[urfdlbMESxyz]2?'?/y;
const REPEAT = /(\s*)(\d*)('?)/y;

/** One bracket being read. The outermost level has no opening bracket. */
interface Level {
  open: "" | "(" | "[";
  separator: "" | "," | ":";
  /** Moves before the separator, once written out. */
  before: number;
  /** Moves since the opening bracket or separator, once written out. */
  count: number;
}

const level = (open: Level["open"]): Level => ({ open, separator: "", before: 0, count: 0 });

/** Tidies the text, and throws `Unreadable` unless it is well formed and within the limits. */
function check(source: string): string {
  const text = source.replace(APOSTROPHES, "'");
  const levels = [level("")];
  let tidy = "";
  let at = 0;

  const add = (token: string) => {
    tidy += tidy === "" || /[[(]$/.test(tidy) ? token : ` ${token}`;
  };

  while (at < text.length) {
    const char = text[at];
    const top = levels[levels.length - 1];

    if (/\s/.test(char)) {
      at++;
    } else if (char === "(" || char === "[") {
      if (levels.length > MAX_DEPTH) {
        throw new Unreadable("too-deep", `Brackets are nested more than ${MAX_DEPTH} deep.`);
      }
      levels.push(level(char));
      add(char);
      at++;
    } else if (char === "," || char === ":") {
      if (top.open !== "[") throw new Unreadable("bracket", `There is a "${char}" outside square brackets.`);
      if (top.separator) throw new Unreadable("bracket", `One pair of square brackets has more than one "," or ":".`);
      if (!top.count) throw new Unreadable("bracket", `There is nothing before a "${char}".`);
      Object.assign(top, { separator: char, before: top.count, count: 0 });
      tidy += char;
      at++;
    } else if (char === ")" || char === "]") {
      const open = char === ")" ? "(" : "[";
      if (top.open !== open) {
        const why = top.open ? `"${top.open}" is closed by "${char}"` : `There is a "${char}" with no "${open}" before it`;
        throw new Unreadable("bracket", `${why}.`);
      }
      if (open === "[" && !top.separator) {
        throw new Unreadable("bracket", 'Square brackets need a "," or ":" between two parts.');
      }
      if (!top.count) throw new Unreadable("bracket", `There is nothing before a "${char}".`);
      at++;

      REPEAT.lastIndex = at;
      const [whole, space, digits, prime] = REPEAT.exec(text)!;
      let times = 1;
      let suffix = "";
      // "(R U) 2" is a repeat, but "(R U) 2R" could also mean the move 2R.
      if (digits && space && /[A-Za-z]/.test(text[at + whole.length] ?? "")) {
        throw new Unreadable("repeat", `It is unclear whether the ${digits.slice(0, 8)} after "${char}" is a repeat count.`);
      }
      if (digits || (prime && !space)) {
        times = digits ? Number(digits) : 1;
        if (times < 1) throw new Unreadable("repeat", "A repeat count must be at least 1.");
        if (times > MAX_REPEATS) {
          throw new Unreadable("too-many-repeats", `A repeat count is more than ${MAX_REPEATS}.`);
        }
        // `cubing` throws on these.
        if (digits.startsWith("0")) throw new Unreadable("repeat", "A repeat count cannot start with 0.");
        suffix = digits + prime;
        at += whole.length;
      }
      levels.pop();
      const once = top.separator === "," ? 2 * (top.before + top.count) : 2 * top.before + top.count;
      levels[levels.length - 1].count += once * times;
      tidy += char + suffix;
    } else {
      MOVE.lastIndex = at;
      const move = MOVE.exec(text)?.[0];
      const next = move && text[at + move.length];
      if (!move || (next && /[\d'w]/.test(next))) {
        const seen = /^[A-Za-z0-9']+/.exec(text.slice(at, at + 12))?.[0] ?? String.fromCodePoint(text.codePointAt(at)!);
        throw new Unreadable("unknown-move", `"${seen}" is not a move this app knows.`);
      }
      top.count++;
      add(move);
      at += move.length;
    }
  }

  const last = levels[levels.length - 1];
  if (last.open) throw new Unreadable("bracket", `A "${last.open}" is never closed.`);
  if (!last.count) throw new Unreadable("empty", "There is no algorithm here.");
  if (last.count > MAX_MOVES) {
    throw new Unreadable("too-many-moves", `Written out in full, this is more than ${MAX_MOVES} moves.`);
  }
  return tidy;
}

/** Never throws, whatever the text, and never repairs brackets. */
export function parseAlg(source: string): AlgResult {
  if (source.length > MAX_ALG_LENGTH) {
    const message = `This is longer than ${MAX_ALG_LENGTH} characters.`;
    return { ok: false, problem: { code: "too-long", message } };
  }
  try {
    const text = check(source);
    const moves = [...Alg.fromString(text).expand().experimentalLeafMoves()].map(({ family, amount }) => ({
      family: family.endsWith("w") ? family[0].toLowerCase() : family,
      amount,
    }));
    return { ok: true, alg: { text, moves } };
  } catch (error) {
    if (!(error instanceof Unreadable)) return { ok: false, problem: UNEXPECTED_PROBLEM };
    return { ok: false, problem: { code: error.code, message: error.message } };
  }
}
