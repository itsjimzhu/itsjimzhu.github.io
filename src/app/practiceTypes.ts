/**
 * What the practice screens in src/ui/practice/ render and call. The controller is in
 * src/app/practice/.
 *
 * State is never changed in place: a part whose contents did not change is the same object
 * as before, so turning the cube draws nothing until something on the screen differs.
 */
import type { PieceKind } from "../algs/stickers";
import type { Hold } from "../algs/hold";
import type { LetteringScheme } from "../algs/lettering";
import type { Answers } from "./solvingTypes";

export type { Hold, PieceKind };

/** Which of the pairs that have an algorithm. "today" is a round that ends by itself; the others go on until he stops. */
export type Which = "today" | "weakest" | "all" | "letters" | "picked" | "missed" | "slowest";

/** How many at a time. Null for no limit. */
export const SIZES = [10, 15, 20, null] as const;
export type Size = (typeof SIZES)[number];

/** How long a round of "today" or of sorting may take. */
export const MINUTES = [5, 10, 20] as const;
export type Minutes = (typeof MINUTES)[number];

/** "today" and "sort" end by themselves: once each pair was right, or was asked once. "speed" is one pair with its algorithm shown. */
export type Round = "free" | "today" | "sort" | "speed";

/** Kept in this browser, so that the page opens as he left it. */
export interface Choice {
  kind: PieceKind;
  which: Which;
  /** The first stickers for "letters", by name, so that another lettering changes nothing. */
  letters: Readonly<Record<PieceKind, readonly string[]>>;
  /** Cases for "picked". */
  picked: Readonly<Record<PieceKind, readonly string[]>>;
  size: Size;
  minutes: Minutes;
}

/** What he may change about the trainer. The rest is in src/training/settings.ts. */
export interface Options {
  /** How long he may stop inside an algorithm before the app says what he did. */
  patience: Patience;
  timeLimitS: TimeLimit;
  /** Each pair is followed by its inverse, which is added if it was not chosen. */
  besideInverse: boolean;
  /** Says each pair aloud, and "DNF" for a mistake, if the browser can. */
  sayPairs: boolean;
}
export type Patience = "short" | "medium" | "long";
export const TIME_LIMITS = [null, 10, 20, 30] as const;
export type TimeLimit = (typeof TIME_LIMITS)[number];

export interface PairChip {
  /** As in storage/cases.ts, such as "UFR>UBL>FDR". */
  case: string;
  letters: string;
  /** The name of the first sticker, and both letters. */
  first: string;
  firstLetter: string;
  secondLetter: string;
}

export interface TodayView {
  /** In this round. */
  review: number;
  fresh: number;
  /** To review as well, but too many for this round. */
  reviewLeft: number;
  estimateMs: number;
  /** The next day on which some come back: 1 is tomorrow. Null if none does. */
  next: { count: number; inDays: number } | null;
}

export interface SetupView {
  choice: Choice;
  /** Of this kind. Null while the history is being read. */
  today: TodayView | null;
  /** How many there are to review today. */
  due: Readonly<Record<PieceKind, number>>;
  /** Pairs that were never asked, and how many of them one sorting round takes. */
  sorting: { left: number; now: number };
  /** How many he has learned, so that the weakest of them can be chosen. */
  learned: number;
  options: Options;
  /** Every pair of this kind that has an algorithm, sorted by letters. */
  pairs: readonly PairChip[];
  /** Pairs without one, which cannot be chosen. */
  without: number;
  /** The first letters there are. */
  firsts: readonly { sticker: string; letter: string }[];
  /** How many pairs there are for these. Null while the history is being read. */
  missed: number | null;
  timed: number | null;
  /** What Start would train, in the order they were chosen. */
  chosen: readonly PairChip[];
  /** The one pair that he came here for, from another page. It is instead of his own choice, which is kept. */
  only: PairChip | null;
  /** He came for a speed drill with it. */
  speed: boolean;
  /** That drill compares two algorithms. */
  compare: boolean;
  /** How many match, before `size` limits them. */
  matching: number;
  /** How many of `chosen` he has never got right. */
  fresh: number;
  /** Letters of the chosen ones whose algorithm leaves the whole cube turned. */
  turned: readonly string[];
  hold: Hold;
  /** False if the hold is only the app's assumption. */
  holdChosen: boolean;
  /** He never chose letters, and never solved or practised with the default ones. Then ask before a round, after the orientation. */
  askLetters: boolean;
  /** The same for the buffers, after the letters. Until then no built-in algorithms are put in. */
  askBuffers: boolean;
  lettering: LetteringScheme;
  changingHold: boolean;
  builtIn: BuiltInHere;
}

/** The algorithms that come with the app. */
export interface BuiltInHere {
  /** How many were put in by themselves since the app was opened, because nothing was saved. 0 if they are gone again. */
  putIn: number;
  /** Why they could not be put in, or null. */
  problem: string | null;
  /** If they are not for the user's buffer of this kind: that buffer, and theirs. */
  otherBuffer: { buffer: string; for: string } | null;
}

/** The feedback on the last thing that happened. The words are in src/ui/practice/words.ts. */
export type Feedback = { readonly id: number } & (
  | {
      kind: "correct";
      letters: string;
      recovered: boolean;
      hinted: boolean;
      /** Something was turned and put back before the pair. The times leave it out. */
      putBack: boolean;
      executionMs: number | null;
      recallMs: number | null;
      /** Its algorithm leaves the whole cube turned. */
      turned: boolean;
      /** While comparing: the algorithm that this time counts for. Null if it counts for neither, or nothing is compared. */
      countsFor: "A" | "B" | "neither" | null;
    }
  | { kind: "incorrect"; letters: string; did: string | null; inverse: boolean }
  /** `sorting`: the pair is new from now on. */
  | { kind: "skipped" | "timeout"; letters: string; sorting: boolean }
  | { kind: "undone"; letters: string; maybeMistake: boolean }
  /** `takenBack`: it was shown as correct or incorrect before. `count` is how many at once. */
  | { kind: "invalid"; letters: string; reason: InvalidWhy; takenBack: boolean; count: number }
);
export type InvalidWhy = "paused" | "hidden" | "not-answering" | "connection" | "moves" | "unconfirmed" | "too-long";

/** Why no pair can be judged now. */
export type Trouble =
  /** No cube is connected. */
  | "disconnected"
  /** It is connected, but gives no answer. */
  | "not-answering"
  /** The page was hidden or asleep, and the cube is being asked where it is. */
  | "returning"
  /** The state is not known at the moment. Usually over in a second. */
  | "sync"
  /** This cube does not number its turns, so a lost one could go unseen. */
  | "unnumbered";

export interface PromptView {
  /** Goes with every action about it. */
  number: number;
  letters: string;
  /** What to show once he asks for it. Null if there is none to show. */
  algorithm: string | null;
  /** `algorithm` is only the turns that the cube reported. */
  isTurns: boolean;
  /** The algorithm leaves the whole cube turned. */
  turned: boolean;
  shown: boolean;
}

/** Where the longest pause was. */
export interface PauseView {
  /** The algorithm up to there, and from there on. */
  before: string;
  after: string;
  ms: number;
  /** These are only the turns that the cube reported, because they are not those of the algorithm. */
  isTurns: boolean;
}

/** A speed drill so far. */
export interface SpeedView {
  letters: string;
  /** Oldest first. A wrong one has no time, nor has one with a false start or lost turns. */
  tries: readonly { ms: number | null; right: boolean }[];
  /** These are of those with a time. */
  lastMs: number | null;
  bestMs: number | null;
  /** Of the last five, without the best and the worst. Null until there are five. */
  lastFiveMs: number | null;
  /** Of all, without the best and the worst. Null until there are three. */
  averageMs: number | null;
  /** In the last one with a time. Null if he did not pause. */
  pause: PauseView | null;
  /** The place that had it in most tries: in `count` of `of`. */
  usualPause: (PauseView & { count: number; of: number }) | null;
  /** Null unless two algorithms are compared. */
  compare: CompareView | null;
}

/** Two algorithms for the pair, done in turn. The first is called A and the second B. */
export interface CompareView {
  sides: readonly [CompareSide, CompareSide];
  /** The one to do now. */
  now: 0 | 1;
  /** Null while it is too close to tell. */
  faster: { side: 0 | 1; byMs: number } | null;
}

/** Only of the tries with a time that were done with its turns, whichever was asked. */
export interface CompareSide {
  id: string;
  text: string;
  isTurns: boolean;
  tries: number;
  bestMs: number | null;
  /** Without the best and the worst. Null until there are three. */
  averageMs: number | null;
  usualPause: SpeedView["usualPause"];
}

export interface DrillView {
  /** "paused" by him, or by the trainer because nobody was there. */
  phase: "waiting" | "recall" | "execution" | "paused";
  pausedIdle: boolean;
  trouble: Trouble | null;
  prompt: PromptView | null;
  /** After a pause, what he did so far is no pair. */
  didOther: boolean;
  /** What Retry does now, about this prompt. */
  retry: { action: "retry" | "retry-last"; letters: string } | null;
  /** A tap that waits for turns that are still on their way. */
  queued: boolean;
  /** Several attempts wait for the cube to confirm them. */
  notConfirming: boolean;
  feedback: Feedback | null;
  right: number;
  done: number;
  round: Round;
  /** Pairs left in a round that ends by itself, with the one that is shown. */
  left: number | null;
  hold: Hold;
  /** The one hold in which the last few wrong pairs would all have been right, or null. */
  otherHold: Hold | null;
  /** Null in other rounds. */
  speed: SpeedView | null;
}

export interface EndView {
  /** Judged ones: right, wrong and out of time. */
  done: number;
  right: number;
  /** Of `right`. */
  recovered: number;
  /** Of `right`, not of `recovered`: with other turns before the pair, which are not in the times. */
  turnedBefore: number;
  /** Of `done`, not of `right`: done correctly, but with the algorithm shown. */
  hinted: number;
  skipped: number;
  /** Turned, but not judged. */
  notCounted: number;
  /** The middle ones, of right attempts without a false start or the algorithm. */
  recallMs: number | null;
  executionMs: number | null;
  /** Of the same ones, without the best and the worst. Null until there are three. */
  recallAverageMs: number | null;
  executionAverageMs: number | null;
  /** All pairs trained together are one, so recall is no recall. */
  onePair: boolean;
  /** After sorting: the pairs that he does not know. */
  again: readonly PairChip[];
  /** The last attempts are still being confirmed. */
  settling: boolean;
  round: Round;
  /** He ended it, before it ended by itself. */
  stopped: boolean;
  /** Pairs with a result, and how many were right at the first try. After sorting: how many he knew. */
  asked: number;
  known: number;
  /** Null until everything is saved and the schedule is worked out again. */
  after: AfterView | null;
  /** Null after other rounds. */
  speed: SpeedView | null;
}

export interface AfterView {
  /** To review tomorrow, of both kinds. */
  tomorrow: number;
  /** What is still to be done today. */
  next: { kind: PieceKind; count: number } | null;
  /** Pairs of this kind that were never asked. */
  unsorted: number;
}

export interface SavingView {
  /** Why saving fails now, or null. */
  problem: string | null;
  /** Attempts that are not saved yet because of it. */
  waiting: number;
  /** Attempts that can never be saved. */
  lost: number;
}

export interface PracticeState {
  status: "loading" | "ready" | "failed";
  /** Why it failed. */
  trouble: string | null;
  stage: "setup" | "drill" | "end";
  setup: SetupView;
  drill: DrillView;
  end: EndView;
  saving: SavingView;
  /** The last thing he asked for could not be done, such as saving the hold. */
  problem: string | null;
  /** The id of the main algorithm of the pair in a speed drill, as it is saved now. */
  mainId: string | null;
}

export interface PracticeActions {
  /** Reads everything again. */
  refresh(): void;
  setKind(kind: PieceKind): void;
  setWhich(which: Which): void;
  setSize(size: Size): void;
  setMinutes(minutes: Minutes): void;
  /** Adds a first letter, or takes it away. */
  toggleLetter(sticker: string): void;
  /** Adds a pair picked by hand, or takes it away. */
  togglePair(name: string): void;
  clearPicked(): void;
  /** Goes from the pair he came for to his own choice. So does every choice above. */
  chooseOwn(): void;
  setOptions(options: Partial<Options>): void;
  changeHold(open: boolean): void;
  /** On a first visit together with the other answers. */
  saveHold(hold: Hold, answers?: Answers): void;
  /** Call these in a click: they connect the cube if there is none, which opens the browser's chooser. */
  start(): void;
  startSorting(): void;
  startWeakest(): void;
  /** Goes on with `next` of the end screen. */
  goOn(): void;
  practiseAgain(which: "missed" | "same"): void;
  /** Makes one of the two that were compared the main one of the pair. */
  makeMain(id: string): void;
  resume(): void;
  /** Saves `otherHold` as the hold, and starts again with the pairs that are left. */
  useOtherHold(): void;

  /** These do nothing if another prompt is shown by now, or this one only just appeared. */
  showAlgorithm(prompt: number): void;
  skip(prompt: number): void;
  retry(prompt: number, action: "retry" | "retry-last"): void;
  pause(): void;
  /** Ends the session and shows how it went. */
  finish(): void;
  toSetup(): void;
  saveAgain(): void;
}

export interface PracticeController {
  getState(): PracticeState;
  subscribe(listener: () => void): () => void;
  readonly actions: PracticeActions;
}
