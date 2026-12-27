/**
 * The pauses and waiting times of the practice page, in one place. Those of the trainer, such
 * as when an attempt is judged, are in src/training/settings.ts, with what was measured.
 */
import type { Patience } from "../practiceTypes";
import { DEFAULT_SETTINGS } from "../../training/settings";

/** How long he may stop inside an algorithm before the app says what he did: the trainer's `judgeMs`. */
export const PATIENCE_MS: Record<Patience, number> = { short: 700, medium: DEFAULT_SETTINGS.judgeMs, long: 1500 };

/** The halves of a slice come up to this far apart, so it is no pause: see src/training/settings.ts. */
export const SLICE_MS = 64;

/** "Undone" is shown for this long. */
export const UNDONE_MS = 3000;

/** A tap this soon after a pair appeared was meant for the one before. */
export const TOO_SOON_MS = 400;
