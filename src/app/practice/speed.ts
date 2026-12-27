/** What a speed drill shows: the times of one pair done again and again, and where he pauses. Pure. */
import { toFaceTurns } from "../../algs/faceTurns";
import type { Hold } from "../../algs/hold";
import type { AlgMove, ParsedAlg } from "../../algs/notation";
import { turnAsHeld } from "../../algs/view";
import type { QuarterTurn } from "../../cube/moves";
import type { AttemptRecord } from "../../training/session";
import { turnsKey } from "../../training/undo";
import type { PauseView, SpeedView } from "../practiceTypes";
import { executionOf, middle } from "./pick";
import { SLICE_MS } from "./times";

/** Part of an algorithm, and how many of the cube's turns it takes. */
interface Step {
  text: string;
  turns: QuarterTurn[];
}

/** The turning time of a clean try. The algorithm is always shown here, so that does not matter. */
export const speedTime = (record: AttemptRecord) => executionOf({ ...record, hinted: false });

const mean = (times: readonly number[]) => (times.length === 0 ? null : times.reduce((sum, ms) => sum + ms, 0) / times.length);

/** As the WCA does it: without the best and the worst of the last five. */
function averageOf5(times: readonly number[]): number | null {
  const lastFive = times.slice(-5).sort((a, b) => a - b);
  return lastFive.length < 5 ? null : mean(lastFive.slice(1, 4));
}

/** `algorithm` is the one that is shown, or null if it has no notation. */
export function speedOf(letters: string, records: readonly AttemptRecord[], algorithm: ParsedAlg | null, hold: Hold): SpeedView {
  const done = records.filter(({ outcome }) => outcome === "correct" || outcome === "incorrect");
  const timed = done.filter((record) => speedTime(record) !== null);
  const times = timed.map((record) => speedTime(record)!);
  const pauses = timed.map((record) => pauseOf(record, algorithm, hold));
  return {
    letters,
    tries: done.map((record) => ({ ms: speedTime(record), right: record.outcome === "correct" })),
    lastMs: times.at(-1) ?? null,
    bestMs: times.length === 0 ? null : Math.min(...times),
    lastFiveMs: averageOf5(times),
    averageMs: mean(times),
    pause: pauses.at(-1) ?? null,
    usualPause: usualOf(pauses),
  };
}

/** The place that had the longest pause in most tries. */
function usualOf(pauses: readonly (PauseView | null)[]): SpeedView["usualPause"] {
  const places = new Map<string, PauseView[]>();
  for (const pause of pauses) {
    if (!pause) continue;
    const place = `${pause.before}|${pause.after}`;
    places.set(place, [...(places.get(place) ?? []), pause]);
  }
  const [most] = [...places.values()].sort((a, b) => b.length - a.length);
  return most ? { ...most[0], ms: middle(most.map(({ ms }) => ms))!, count: most.length, of: pauses.length } : null;
}

/** The longest gap between two steps. Null if there is none longer than between the halves of a slice. */
export function pauseOf({ moves, moveMs }: Pick<AttemptRecord, "moves" | "moveMs">, algorithm: ParsedAlg | null, hold: Hold): PauseView | null {
  const written = algorithm && (asWritten(joined(algorithm.moves), moves, hold) ?? asWritten(algorithm.moves, moves, hold));
  const steps = written ?? asReported(moves, hold);
  let [turns, after, longest] = [0, 0, SLICE_MS];
  steps.forEach((step, i) => {
    const [from, to] = [moveMs[turns - 1] ?? null, moveMs[turns] ?? null];
    if (from !== null && to !== null && to - from > longest) [after, longest] = [i, to - from];
    turns += step.turns.length;
  });
  const text = (some: readonly Step[]) => some.map((step) => step.text).join(" ");
  return after === 0 ? null : { before: text(steps.slice(0, after)), after: text(steps.slice(after)), ms: longest, isTurns: !written };
}

const nameOf = ({ family, amount }: AlgMove) => family + (Math.abs(amount) === 2 ? "2" : amount < 0 ? "'" : "");

/** Puts moves of one layer that meet together, as he does them: R' R2 is R. */
function joined(moves: readonly AlgMove[]): AlgMove[] {
  const all: AlgMove[] = [];
  for (const move of moves) {
    const last = all.at(-1);
    if (last?.family !== move.family) {
      all.push(move);
      continue;
    }
    all.pop();
    const amount = (((last.amount + move.amount) % 4) + 4) % 4;
    if (amount !== 0) all.push({ ...move, amount: amount === 3 ? -1 : amount });
  }
  return all;
}

const AXIS: Record<string, string> = { U: "y", D: "y", R: "x", L: "x", F: "z", B: "z" };

/** These moves of the algorithm, if the turns are exactly those. Only then are slices, wide moves and rotations known. */
function asWritten(moves: readonly AlgMove[], done: readonly QuarterTurn[], hold: Hold): Step[] | null {
  const lists = toFaceTurns({ text: "", moves }, hold).moves;
  const steps: Step[] = [];
  let rotations = "";
  for (const move of moves) {
    if ("xyz".includes(move.family)) {
      rotations += `${nameOf(move)} `;
      continue;
    }
    const turns = lists.shift()!;
    const text = rotations + nameOf(move);
    rotations = "";
    const last = steps.at(-1);
    // Turns about one axis may be done in either order, so they are one step.
    if (last && AXIS[last.turns[0][0]] === AXIS[turns[0][0]]) steps[steps.length - 1] = { text: `${last.text} ${text}`, turns: [...last.turns, ...turns] };
    else steps.push({ text, turns });
  }
  let at = 0;
  const same = steps.every(({ turns }) => turnsKey(done.slice(at, (at += turns.length))) === turnsKey(turns));
  if (!same || at !== done.length) return null;
  if (rotations) steps[steps.length - 1].text += ` ${rotations.trim()}`;
  return steps;
}

function asReported(done: readonly QuarterTurn[], hold: Hold): Step[] {
  const steps: Step[] = [];
  for (const turn of done) {
    const last = steps.at(-1);
    if (last?.turns.length === 1 && last.turns[0] === turn) steps[steps.length - 1] = { text: `${turnAsHeld(turn, hold)[0]}2`, turns: [turn, turn] };
    else steps.push({ text: turnAsHeld(turn, hold), turns: [turn] });
  }
  return steps;
}
