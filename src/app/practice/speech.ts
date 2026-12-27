/** Says each pair and result aloud, so that he need not look. It only listens to what the screen shows. */
import type { DrillView } from "../practiceTypes";
import type { Practice } from "./controller";

const spell = (letters: string) => [...letters].join(", ");

/** What is new since `old`, which is null at the start of a round. `asks` is the prompt whose letters are in it. */
function newsOf(now: DrillView, old: DrillView | null): { text: string; asks: number | null } {
  const { feedback, prompt } = now;
  const words: string[] = [];
  const result = feedback?.id === old?.feedback?.id ? null : feedback;
  if (result?.kind === "correct") words.push("Right");
  else if (result?.kind === "incorrect") words.push(result.did ? `Wrong, that was ${spell(result.did)}` : "Wrong");
  else if (result?.kind === "timeout" || (now.didOther && !old?.didOther)) words.push("Wrong");
  else if (result?.kind === "undone") words.push("Undone");
  if (now.phase === "paused" && old?.phase !== "paused") words.push("Paused");
  if (now.trouble === "disconnected" && old && old.trouble !== "disconnected") words.push("Connection lost");
  // After an undoing it is asked afresh, and it may have been cut off.
  const asks = prompt && (prompt.number !== old?.prompt?.number || result?.kind === "undone") ? prompt.number : null;
  if (asks !== null) words.push(spell(prompt!.letters));
  return { text: words.join(". "), asks };
}

/** Gives a function that stops it. */
export function sayPairs(practice: Pick<Practice, "getState" | "subscribe" | "said">, speech: SpeechSynthesis): () => void {
  let old: DrillView | null = null;
  // Also keeps it in memory: Chrome may otherwise drop it before its end is told.
  let message: SpeechSynthesisUtterance | null = null;
  /** The prompt whose letters are being said now. */
  let asking: number | null = null;

  const say = (text: string, asks: number | null) => {
    speech.cancel();
    asking = null;
    const next = (message = new SpeechSynthesisUtterance(text));
    next.lang = "en-US";
    next.onstart = () => {
      if (next === message) asking = asks;
    };
    next.onend = () => {
      if (next !== message) return;
      asking = null;
      if (asks !== null) practice.said(asks);
    };
    speech.speak(next);
  };

  const stop = practice.subscribe(() => {
    const { stage, drill, setup } = practice.getState();
    const before = old;
    old = stage === "drill" ? drill : null;
    if (!old || !setup.options.sayPairs) return;
    const { text, asks } = newsOf(drill, before);
    if (text) say(text, asks);
    // He did not wait for the end.
    else if (asking !== null && drill.phase === "execution" && before?.phase !== "execution") practice.said(asking);
  });
  return () => {
    stop();
    speech.cancel();
  };
}
