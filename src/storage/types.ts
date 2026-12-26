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
import type { QuarterTurn } from "../cube/moves";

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

export const ALGORITHM_SOURCES = ["sheet", "typed", "cube"] as const;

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
  createdAt: string;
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
}

/**
 * - "incorrect": judged, and it did something else.
 * - "invalid": could not be judged, for example because moves were missed.
 */
export const OUTCOMES = ["correct", "incorrect", "skipped", "timeout", "invalid"] as const;

export interface Attempt {
  id: string;
  sessionId: string;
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
   */
  hinted: boolean;
  /**
   * From the prompt to the first turn, however long that was. Never negative: if the
   * clocks put the first turn before the prompt, it is not known, so null.
   */
  recallMs: number | null;
  /** Null exactly when `recallMs` is. */
  recallTiming: Timing | null;
  /** From the first turn to the one that finished the case, including any false start. */
  executionMs: number | null;
  /** The case that was actually done, "other" if it was no single case, or null if not worked out. */
  done: string | null;
  /** Every turn, as the cube reported it, by colour. */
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

/** For input the user can correct. Storage that does not work throws a `StorageError` instead. */
export type Result<T> = { ok: true; value: T } | { ok: false; message: string };
