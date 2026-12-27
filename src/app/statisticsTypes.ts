/** The contract between the statistics screens and the code behind them. Times are in ms. */
import type { PieceKind } from "../algs/stickers";
import type { SolveKind } from "../storage/types";
import type { ResultView } from "./solvingTypes";

export type { PieceKind, SolveKind };

export interface SolveRow {
  id: string;
  /** ISO 8601. */
  startedAt: string;
  /** Null for a DNF. */
  totalMs: number | null;
  memoMs: number | null;
  solveMs: number | null;
  /** Of the solves up to this one. */
  averageOf5: Average;
  averageOf12: Average;
}

/** An average can be a DNF. Null if there are too few solves. */
export type Average = number | "DNF" | null;

/** Of the single, the average of 5 and that of 12. */
export type Times = readonly { best: Average; rolling: Average }[];
export type Splits = Record<PieceKind, Times>;

/** The solves of one kind. */
export interface SolvesView {
  /** Newest first. */
  rows: readonly SolveRow[];
  total: Times;
  /** For these a DNF is a DNF too. */
  memo: Times;
  solve: Times;
  /** The last ones, oldest first, null for a DNF. */
  latest: readonly (number | null)[];
  solved: number;
}

/** One solve, as on its result screen. */
export interface OpenedSolve extends ResultView {
  /** As he sees the turns. */
  scramble: readonly string[];
  /** Whether the cube was solved before the scramble. */
  fromSolved: boolean;
}

/** Seven days. */
export interface WeekView {
  /** Pairs that were right from memory at least once, up to the end of the week. */
  known: number;
  /** First tries, and how many of them were right. */
  firsts: number;
  right: number;
  recallMs: number | null;
  turningMs: number | null;
}

/** One pair, from its latest tries. */
export interface PairStats {
  case: string;
  letters: string;
  /** Without speed drills. Both are 0 if there were only those. */
  tries: number;
  right: number;
  recallMs: number | null;
  turningMs: number | null;
  /** Both together. */
  timeMs: number | null;
}

export type PairOrder = "slowest" | "missed" | "weakest";

export interface PairsView {
  /** How many pairs there are. */
  all: number;
  /** The last 7 days, and the 7 before. */
  weeks: readonly [WeekView, WeekView];
  /** How many pairs were ever tried. */
  tried: number;
  /** Works it out when it is called. */
  list(order: PairOrder): readonly PairStats[];
}

export interface StatisticsView {
  solves: Record<SolveKind, SolvesView>;
  /** The edges and the corners of the full solves. It takes long, so it works in short steps. Null if it was stopped. */
  splits(stop: AbortSignal): Promise<Splits | null>;
  /** Null until they are read. */
  pairs: Record<PieceKind, PairsView> | null;
}
