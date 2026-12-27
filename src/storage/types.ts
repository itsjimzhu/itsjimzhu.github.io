/**
 * What is saved in the browser and in export files. Every field is always present, and
 * unknown values are `null`, never left out or estimated.
 *
 * Privacy. Exports are shared, so nothing here may hold a MAC address or a Bluetooth or
 * hardware name. No field takes free text: each is a number, a date, a fixed word, a
 * random id or something from the cube. Keep it that way. check.ts refuses anything else,
 * including fields that are not listed here.
 *
 * Cases are written as sticker names, such as "UFR>UBL>FDR": see cases.ts. Letters are
 * only added for display and in the CSV.
 */
import type { Hold } from "../algs/hold";
import type { LetteringScheme } from "../algs/lettering";
import type { OuterMove, QuarterTurn } from "../cube/moves";

/** Each is saved, chosen and merged separately. */
export interface Settings {
  /** Sticker names, such as "UF" and "UFR". */
  edgeBuffer: string;
  cornerBuffer: string;
  lettering: LetteringScheme;
  hold: Hold;
}

export const SETTING_NAMES = ["edgeBuffer", "cornerBuffer", "lettering", "hold"] as const satisfies readonly (keyof Settings)[];
export type SettingName = (typeof SETTING_NAMES)[number];

/**
 * Where a time came from.
 * - "device": the cube's clock.
 * - "host": when the app received the moves.
 * - "uncertain": either, but a move was recovered later or the clocks disagree.
 */
export const TIMINGS = ["device", "host", "uncertain"] as const;
export type Timing = (typeof TIMINGS)[number];

/**
 * - "built-in": it came with the app, and is as it came. Once edited it is "typed".
 * - "sheet": from a sheet that the user imported. A built-in one that is in the sheet too becomes this.
 */
export const ALGORITHM_SOURCES = ["sheet", "typed", "cube", "built-in"] as const;

export interface Algorithm {
  /** A random UUID, like every id here, so that files from two devices can be merged. */
  id: string;
  case: string;
  /** Notation that does the case. Null only if it came from the cube without any. */
  text: string | null;
  source: (typeof ALGORITHM_SOURCES)[number];
  /** What the cube reported, by colour. This and the next three are null unless `source` is "cube". */
  faceTurns: QuarterTurn[] | null;
  /** One for each turn, in ms from the first turn that has a time. Null where there is no time. */
  turnMs: (number | null)[] | null;
  /** For `turnMs`. Null exactly when no turn has a time. */
  turnTiming: Timing | null;
  /** How the cube was held. Without it, `faceTurns` cannot be matched to the case. */
  hold: Hold | null;
  /** The one to show for this case. At most one per case, which the database enforces. */
  isMain: boolean;
  /**
   * When it was saved, or marked as the user's by a sheet. Always later than those that the
   * case had then, if need be by a millisecond, so that it gives their order.
   */
  createdAt: string;
}

/**
 * A year, and the most that any length of time can be. A prompt can be left open for days,
 * and that attempt must still be saved, with the time as it was. This only catches a date
 * saved as a length of time by mistake.
 */
export const MAX_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * The trainer's own settings. They decide what "incorrect", "recovered" and "timeout" mean,
 * so attempts from sessions where they differ are not quite comparable. src/training/ says
 * how each is used. The hold is one of them too, but is in `Settings`.
 */
export interface TrainerSettings {
  /** After this long without a turn, an attempt may also be judged from that state. */
  restMs: number;
  /** After this long without a turn, say what was done, or confirm a recovered attempt. */
  judgeMs: number;
  /** The same, but only for saying what was done, when the list has just one case. */
  judgeRepeatedMs: number;
  /** From the prompt. Null for no limit. */
  timeLimitMs: number | null;
  /** How long to wait for turns that the cube says it made but has not reported. */
  lateMovesMs: number;
  /** After stopping, how long to wait for the cube to confirm the last attempts. */
  confirmMs: number;
  /** Times are "uncertain" if the clocks, or the turn and its handling, differ by more. */
  clockToleranceMs: number;
  /** How many of the last cases are not chosen again. Fewer if the list is short. With one case, 0 marks a speed drill. */
  avoidRecent: number;
  /** At least how many other cases come before a missed one returns. On a short list it is only more likely then. */
  missedAfter: number;
  /** Put each case next to its inverse. */
  besideInverse: boolean;
}

export const SESSION_MODES = ["3-style"] as const;
export const SESSION_CUBES = ["bluetooth", "simulated"] as const;

export interface Session {
  id: string;
  mode: (typeof SESSION_MODES)[number];
  /** Keeps practice with the simulated cube apart from the real one. */
  cube: (typeof SESSION_CUBES)[number];
  /** Wall time, ISO 8601 in UTC, such as "2026-01-31T09:30:00.000Z". */
  startedAt: string;
  /** Null while it is running, or if the page was closed before it ended. */
  endedAt: string | null;
  /** Such as "0.0.1". */
  appVersion: string;
  /** Full Git commit of the build, or null for a local build. */
  appCommit: string | null;
  /** As they were in this session. The hold is needed to interpret its moves. */
  settings: Settings;
  /** The same for the trainer's. They cannot change during a session. */
  trainer: TrainerSettings;
  /**
   * How many cases were being trained. With 1, the user knew what came next, so recall
   * times are not real recall, and `judgeRepeatedMs` applied.
   */
  caseCount: number;
}

/**
 * - "incorrect": judged, and it did something else.
 * - "invalid": could not be judged, for example because moves were missed.
 */
export const OUTCOMES = ["correct", "incorrect", "skipped", "timeout", "invalid"] as const;

/** Why an attempt is invalid. The first five are about the connection, and the rest are not. */
export const INVALID_REASONS = [
  /** The state could no longer be trusted, for a reason that is not one of the next four. */
  "sync-lost",
  "moves-missing",
  "disconnected",
  /** The cube's own state was not the one we had. */
  "state-corrected",
  /** The cube never confirmed the state that this was judged from. */
  "unconfirmed",
  "too-many-turns",
  /** The user paused or stopped part-way, or before the first of `moves` if `leadIn` has turns. */
  "paused",
  "stopped",
] as const;
export type InvalidReason = (typeof INVALID_REASONS)[number];

export interface Attempt {
  id: string;
  sessionId: string;
  /**
   * Counts the prompts of the session from 1, so it gives the order even if `promptedAt` is
   * the same or goes back. One that is missing was dropped before anything was turned.
   */
  number: number;
  case: string;
  /**
   * The main algorithm for the case when it was prompted, or null if there was none. It
   * may have been edited or deleted since, so it need not be among the saved algorithms.
   */
  algorithmId: string | null;
  promptedAt: string;
  /**
   * When it was finished, skipped, timed out or found invalid. Like `promptedAt` this is
   * wall time, so it can be the earlier of the two if the device's clock was corrected.
   */
  endedAt: string;
  outcome: (typeof OUTCOMES)[number];
  /** Null exactly when the outcome is not "invalid". */
  invalidReason: InvalidReason | null;
  /** Correct, but judged from a pause part-way because of a false start. */
  recovered: boolean;
  /**
   * The index in `moves` of the first turn of the part that was accepted. At least 1,
   * because the false start comes before it. Null exactly when not `recovered`.
   */
  recoveredFrom: number | null;
  /**
   * An algorithm for the case was shown before the attempt ended, so it was not pure
   * recall. Possible without an `algorithmId`: a case can have algorithms but no main one.
   *
   * Also true for a "skipped" one in a sorting round, where Skip is called "Don't know", even if
   * nothing was shown. Either way he did not know it. Elsewhere a skip alone says nothing.
   */
  hinted: boolean;
  /**
   * From `promptedAt` to the first of `moves`, however long that was. Never negative: if
   * the clocks put the first turn before the prompt, it is not known, so null.
   *
   * If the user undid a mistake while the prompt was shown, both count from the end of
   * that. The user may have been looking at the prompt for much longer, so do not compare
   * this recall with others. `leadIn` says how to find these. Turns right after the prompt that
   * cancelled out, or that were put back before the pair, are in `leadIn` too, but there the
   * time still counts from the prompt.
   */
  recallMs: number | null;
  /** Null exactly when `recallMs` is. */
  recallTiming: Timing | null;
  /** From the first turn to the one that finished the case, including any false start. */
  executionMs: number | null;
  /** The case that was actually done, "other" if it was no single case, or null if not worked out. */
  done: string | null;
  /**
   * Turns between the attempt before and this one that were left out of both. Usually none.
   * - Some right after the prompt that cancelled out: the end of the algorithm before.
   * - Some put back before the pair was done, with or without a pause: `moves` begins with
   *   the pair. Only when a pair was done, so not in attempts that are, say, skipped.
   * - Some that undid a mistake. Then `startFacelets` is that of an earlier "incorrect"
   *   attempt, with nothing correct in between. If this `case` is the inverse of that one's,
   *   or is what was `done` there, it may really have been a second mistake: the turns are
   *   exactly the first one's backwards, so nothing can tell. It counts for nothing.
   * - Some made while paused.
   *
   * So the end of the attempt before, with these turns, gives `startFacelets`. If not, turns
   * were lost in between, or there were over 1,000 of these, and only the last are here.
   */
  leadIn: QuarterTurn[];
  /** Every turn of the attempt, as the cube reported it, by colour. */
  moves: QuarterTurn[];
  /**
   * One for each move, in ms from the first move that has a time. Null where there is no
   * time. Raw values: they can go backwards, as device/types.ts explains.
   */
  moveMs: (number | null)[];
  /** For `moveMs` and `executionMs`. Null exactly when no move has a time. */
  moveTiming: Timing | null;
  /** The cube before the first move, as in cube/facelets.ts. Null if unknown. */
  startFacelets: string | null;
}

export const SOLVE_KINDS = ["edges", "corners", "full"] as const;
export type SolveKind = (typeof SOLVE_KINDS)[number];

/**
 * - "given-up": also during the memo. Then there are no `moves`.
 * - "lost-track": turns were lost, or the cube never confirmed them. There are no `moves` either.
 */
export const SOLVE_OUTCOMES = ["solved", "given-up", "lost-track"] as const;

/** One timed solve. The pairs are not saved: `findPairs` in src/solves/ works them out from this. */
export interface SavedSolve {
  id: string;
  cube: (typeof SESSION_CUBES)[number];
  /** When the memo started, as in a session. */
  startedAt: string;
  appVersion: string;
  appCommit: string | null;
  kind: SolveKind;
  /** By colour, and from `scrambleStart`, which need not be solved. It leads to `startFacelets`. */
  scramble: OuterMove[];
  scrambleStart: string;
  /** The cube when the memo started. */
  startFacelets: string;
  outcome: (typeof SOLVE_OUTCOMES)[number];
  /** By the host's clock. */
  memoMs: number | null;
  /** Null exactly when `memoMs` is. */
  memoTiming: Timing | null;
  /** From the first turn to the last. */
  solveMs: number | null;
  /** These three are as in an attempt. */
  moves: QuarterTurn[];
  moveMs: (number | null)[];
  moveTiming: Timing | null;
  /** As they were then. The hold is needed to name the pairs. */
  settings: Settings;
}

/** For input the user can correct. Storage that does not work throws a `StorageError` instead. */
export type Result<T> = { ok: true; value: T } | { ok: false; message: string };
