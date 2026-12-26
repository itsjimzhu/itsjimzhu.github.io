/**
 * SYNTHETIC algorithms and sheets, for tests and screenshots. Each is a well-known A-perm
 * or U-perm with setup turns found by a search, so none comes from anyone's own sheet.
 */
import { algEffect, stickerGoesTo } from "../../../algs/effect";
import { DEFAULT_SCHEME } from "../../../algs/lettering";
import { parseAlg, type ParsedAlg } from "../../../algs/notation";
import { isLegalPair, legalPairs, namePair } from "../../../algs/pairs";
import { sticker, stickerName, type PieceKind } from "../../../algs/stickers";
import { OUTER_MOVES, invertMove } from "../../../cube/moves";
import type { KPuzzle } from "../../../cube/state";
import { caseOf } from "../../../storage/cases";

const BASE = {
  corner: { text: "x R' U R' D2 R U' R' D2 R2 x'", buffer: "UFR" },
  edge: { text: "R U' R U R U R U' R' U' R2", buffer: "UF" },
};

function read(text: string): ParsedAlg {
  const result = parseAlg(text);
  if (!result.ok) throw new Error(`${text}: ${result.problem.message}`);
  return result.alg;
}

/** One algorithm for every pair of the buffer, by case. */
export function madeUpAlgorithms(cube: KPuzzle, buffer: string): Map<string, string> {
  const { text } = BASE[sticker(buffer).kind];
  const turns = OUTER_MOVES.map((move) => ({ move, undo: algEffect(cube, read(invertMove(move))) }));
  const base = startCycle(cube, sticker(buffer).kind);
  // From the base cycle outwards: which stickers would these turns bring to the base cycle?
  const setups = new Map<string, string>();
  let edge = [0, 1, 2].map((i) => ({ names: [...base.slice(i), ...base.slice(0, i)], setup: "" }));
  while (edge.length) {
    const next: typeof edge = [];
    for (const { names, setup } of edge) {
      const key = names.join(">");
      if (setups.has(key)) continue;
      setups.set(key, setup);
      for (const { move, undo } of turns) {
        next.push({ names: names.map((name) => stickerName(stickerGoesTo(undo, sticker(name)))), setup: `${move} ${setup}`.trim() });
      }
    }
    edge = next;
  }
  return new Map(
    legalPairs(buffer).map((pair) => {
      const setup = setups.get(caseOf(pair));
      if (setup === undefined) throw new Error(`No made-up algorithm for ${caseOf(pair)}`);
      return [caseOf(pair), setup ? `[${setup}: ${text}]` : text];
    }),
  );
}

function startCycle(cube: KPuzzle, kind: PieceKind): string[] {
  const { text, buffer } = BASE[kind];
  const effect = algEffect(cube, read(text));
  // An edge or corner that the algorithm moves, wherever that is.
  for (const start of Object.keys(DEFAULT_SCHEME[kind])) {
    const pair = namePair(cube, effect, start);
    if (pair && isLegalPair(pair)) return [pair.buffer, pair.first, pair.second];
  }
  throw new Error(`This is no 3-cycle: ${text}, ${buffer}`);
}

/** A whole sheet in the layout that the app reads, with sticker names and letters. */
export function madeUpSheet(cube: KPuzzle, kind: PieceKind, change: (name: string, text: string) => string = (_, text) => text): string {
  const buffer = BASE[kind].buffer;
  const algorithms = madeUpAlgorithms(cube, buffer);
  const letters = DEFAULT_SCHEME[kind];
  const names = Object.keys(letters).filter((name) => [...algorithms.keys()].some((each) => each.split(">")[1] === name));
  const cell = (first: string, second: string) => {
    const name = `${buffer}>${first}>${second}`;
    const text = algorithms.get(name);
    return `"${text ? change(name, text) : ""}"`;
  };
  return [
    [`${buffer}>x>y`, "", ...names],
    ["", "", ...names.map((name) => letters[name])],
    ...names.map((second) => [second, letters[second], ...names.map((first) => cell(first, second))]),
  ]
    .map((row) => row.join(","))
    .join("\r\n");
}
