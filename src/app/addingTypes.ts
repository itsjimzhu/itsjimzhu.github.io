/**
 * What the screens for adding an algorithm in src/ui/adding/ render and call. The controller
 * is in src/app/adding/, and src/learn/ decides what was done and what may be saved.
 *
 * State is never changed in place, and parts that did not change are the same objects.
 */
import type { Hold } from "../algs/hold";
import type { PieceKind } from "../algs/stickers";
import type { Doing } from "../learn/doing";

export type { Doing, Hold, PieceKind };

export interface AddPair {
  /** As in storage/cases.ts, such as "UFR>UBL>FDR". */
  case: string;
  /** In the user's lettering. */
  letters: string;
  kind: PieceKind;
  buffer: string;
  first: string;
  second: string;
}

/** What the cube reported. A slice arrives as two turns, so this is not quite what he did. */
export interface TurnsView {
  /** By place in his hold, with two the same as a half turn. */
  text: string;
  /** In quarter turns. */
  count: number;
}

export interface Notation {
  text: string;
  wide: boolean;
  /** It leaves the whole cube turned. */
  endsTurned: boolean;
}

/** The notation that will be saved. */
export type NotationChoice = number | "typed";

export type TypedCheck =
  /** `asPerformed`: it stands for the same turns, not only the same effect. */
  | { ok: true; asPerformed: boolean; endsTurned: boolean }
  | { ok: false; message: string };

export interface SavedView {
  id: string;
  text: string;
  /** `text` is only the turns that the cube reported. */
  isTurns: boolean;
  isMain: boolean;
}

export interface ResultView {
  pair: AddPair;
  hold: Hold;
  turns: TurnsView;
  /** How many of the turns cancel others. Not a fault: slices do that too. */
  cancelling: number;
  /** The cube was turned after Done, or may have been. Those turns are not in this. */
  turnedSince: boolean;
  /** Null if no pair was asked for. */
  asked: "this" | "inverse" | "other" | null;
  /** The saved one with the same turns. Then there is nothing to save. */
  same: SavedView | null;
  /** Saved for this pair already. They stay. */
  others: readonly SavedView[];
  /** The algorithm that will be the main one: an id, or "new". */
  main: string;
  /** Up to three, best first. Null while they are looked for. */
  notations: readonly Notation[] | null;
  choice: NotationChoice;
  typed: string;
  /** Null if nothing is typed. */
  check: TypedCheck | null;
  canSave: boolean;
}

export type Stage =
  /** `waiting`: he tapped start, and it goes on once the cube is connected. */
  | { name: "ready"; waiting: boolean }
  | {
      name: "doing";
      /** He may turn the cube only in "go". */
      phase: "wait" | "go" | "check";
      hold: Hold;
      turns: TurnsView;
      /**
       * Why it is "go" again after Done.
       * - "too-soon": no turn had arrived.
       * - "late": the first turn arrived only after Done, so it may not have been the end.
       */
      note: "too-soon" | "late" | null;
    }
  /** `turns` are those that arrived before it failed. */
  | { name: "failed"; message: string; turns: TurnsView; hopeless: boolean }
  /** It was taken down, but is not a pair from a buffer. */
  | { name: "other"; does: Exclude<Doing, { kind: "pair" }>; hold: Hold; turns: TurnsView; buffers: { corner: string; edge: string }; turnedSince: boolean }
  | { name: "result"; result: ResultView }
  | {
      name: "saved";
      pair: AddPair;
      text: string;
      isTurns: boolean;
      isMain: boolean;
      endsTurned: boolean;
      /** It was saved, but could not be made the main one, or the other way round. */
      mainFailed: boolean;
    };

export interface AddingState {
  status: "loading" | "ready" | "failed";
  /** Why it failed. */
  trouble: string | null;
  stage: Stage;
  /** For the next attempt. */
  hold: Hold;
  /** False if the hold is only the app's assumption. */
  holdChosen: boolean;
  changingHold: boolean;
  /** The pair he came here for. */
  wanted: AddPair | null;
  /** A finished one that is not saved would be lost by this. */
  question: "again" | "leave" | null;
  saving: boolean;
  /** Something he asked for could not be done. */
  problem: string | null;
  /**
   * The built-in algorithms: how many the app put in by itself since it was opened, and why
   * it could not. He can add his own in any case.
   */
  builtIn: { putIn: number; problem: string | null };
}

export interface AddingActions {
  /** Reads the settings and algorithms again, and tries again to put in the built-in ones if that failed. */
  refresh(): void;
  changeHold(open: boolean): void;
  saveHold(hold: Hold): void;
  /**
   * For Start, Again and Add another. Asks first if that would lose something. Call it in a
   * click: it connects the cube if there is none, which opens the browser's chooser.
   */
  start(): void;
  done(): void;
  /** Gives up the attempt. */
  cancel(): void;
  /** The answers to `question`. Leaving itself is up to the page. */
  keep(): void;
  loseAndStart(): void;

  choose(notation: NotationChoice): void;
  type(text: string): void;
  chooseMain(id: string): void;
  save(): void;
}

export interface AddingController {
  getState(): AddingState;
  subscribe(listener: () => void): () => void;
  readonly actions: AddingActions;
}
