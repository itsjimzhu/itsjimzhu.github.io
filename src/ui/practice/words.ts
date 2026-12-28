/** What the practice screens say. Each has a sign and words, so that nothing depends on colour. */
import type { CompareView, DrillView, EndView, Feedback, Hold, InvalidWhy } from "../../app/practiceTypes";
import { COLOURS } from "../library/colours";

/** 1234 becomes "1.23 s". */
export const seconds = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(2)} s`);

/** The two that are compared, in their order. */
export const SIDES = ["A", "B"] as const;
export const fasterWords = ({ faster }: CompareView) => (faster ? `${SIDES[faster.side]} is ${seconds(faster.byMs)} faster` : "Too close to tell yet");

export const many = (count: number, thing: string) => `${count} ${thing}${count === 1 ? "" : "s"}`;

/** 1 is tomorrow. */
export const dayWords = (inDays: number) => (inDays === 1 ? "tomorrow" : `in ${inDays} days`);

export const holdWords = ({ top, front }: Hold) => `${COLOURS[top]} on top, ${COLOURS[front].toLowerCase()} in front`;

export interface Said {
  tone: "good" | "wrong" | "neutral";
  sign: string;
  title: string;
  detail: string;
}

const NOT_COUNTED: Record<InvalidWhy, string> = {
  paused: "You paused part-way.",
  hidden: "The page was hidden.",
  "not-answering": "The cube did not answer.",
  connection: "Connection lost.",
  moves: "Some turns did not arrive.",
  unconfirmed: "The cube did not confirm.",
  "too-long": "That was too many turns.",
};

const NEW_NOW = "It counts as new. Retry takes that back.";

export function feedbackWords(feedback: Feedback): Said {
  switch (feedback.kind) {
    case "correct": {
      const { letters, recovered, hinted, putBack, executionMs, recallMs, countsFor } = feedback;
      // After turns that were put back, what came before the pair was not only recall.
      const before = putBack ? ", without what you put back" : recallMs === null ? "" : `, after ${seconds(recallMs)}`;
      const time = executionMs === null ? "No time" : countsFor ? `${seconds(executionMs)} for ${countsFor}` : seconds(executionMs) + before;
      const notes = [recovered && hinted ? "False start and help." : recovered ? "After a false start." : hinted ? "With help." : ""].filter(Boolean);
      return { tone: "good", sign: recovered ? "↷" : "✓", title: `${letters} correct`, detail: [...notes, time].join(" ") };
    }
    case "incorrect": {
      const { letters, did, inverse } = feedback;
      return { tone: "wrong", sign: "✕", title: did ? `You did ${did}, not ${letters}` : `Not ${letters}`, detail: inverse ? "That is the inverse." : "" };
    }
    case "skipped":
      if (feedback.sorting) return { tone: "neutral", sign: "»", title: `${feedback.letters} not known`, detail: NEW_NOW };
      return { tone: "neutral", sign: "»", title: `${feedback.letters} skipped`, detail: "It comes back later." };
    case "timeout":
      return { tone: "wrong", sign: "✕", title: `${feedback.letters}: time is up`, detail: feedback.sorting ? NEW_NOW : "It comes back later." };
    case "undone":
      return {
        tone: "neutral",
        sign: "↶",
        title: "Undone",
        detail: feedback.maybeMistake ? `Not counted, even if you meant it as ${feedback.letters}.` : `Not counted. Now ${feedback.letters}.`,
      };
    case "invalid": {
      const { letters, reason, takenBack, count } = feedback;
      const title = count > 1 ? `The last ${count} do not count` : `${letters} does not count${takenBack ? " after all" : ""}`;
      return { tone: "neutral", sign: "?", title, detail: NOT_COUNTED[reason] };
    }
  }
}

/** The line under the letters: about the pair that is shown. */
export function aboutWords({ prompt, didOther, queued, notConfirming, retry, feedback, phase, hold, otherHold }: DrillView): string | null {
  if (queued) return "One moment, some turns are still arriving.";
  if (otherHold) return `Your last few pairs are right with ${holdWords(otherHold).toLowerCase()}. Pause to change the orientation.`;
  if (didOther && prompt) return `Not ${prompt.letters} so far. Go on, or tap Retry${retry ? ` ${retry.letters}` : ""}. Orientation: ${holdWords(hold).toLowerCase()}.`;
  if (feedback?.kind === "correct" && feedback.turned && phase === "recall") return `! Turn the cube back: ${holdWords(hold).toLowerCase()}.`;
  if (notConfirming) return "Hold the cube still for a moment, so that it can confirm the last pairs.";
  return null;
}

/** The points at the end of a round, for what there is: how it went, how attempts were counted, and what is left. */
export function endPoints({ round, asked, known, recovered, turnedBefore, hinted, skipped, notCounted, onePair, after }: EndView): string[] {
  const isSorting = round === "sort";
  const today = round === "today" ? after : null;
  return [
    round !== "free" && asked > 0 && `${known}/${asked} ${isSorting ? "known" : "right first try"}`,
    recovered > 0 && `${recovered} right after a false start (not timed)`,
    turnedBefore > 0 && `${turnedBefore} with extra turns first${onePair ? "" : " (recog not timed)"}`,
    hinted > 0 && `${hinted} with alg shown (counts as missed)`,
    skipped > 0 && !isSorting && `${skipped} skipped`,
    notCounted > 0 && `${notCounted} not judged`,
    today?.next && `Still today: ${many(today.next.count, `${today.next.kind} pair`)}`,
    today && today.tomorrow > 0 && `Tomorrow: ${today.tomorrow} to review`,
    isSorting && after && after.unsorted > 0 && `Not asked yet: ${after.unsorted}`,
  ].filter((point) => typeof point === "string");
}
