/** Says the letters of each new pair, and "DNF" for a mistake. It only listens to what the screen shows. */
import type { DrillView } from "../practiceTypes";
import type { Practice } from "./controller";

export function sayPairs(practice: Pick<Practice, "getState" | "subscribe">, speech: SpeechSynthesis): void {
  let old: DrillView | null = null;
  practice.subscribe(() => {
    const { stage, drill, setup } = practice.getState();
    const before = old;
    old = stage === "drill" ? drill : null;
    if (!old || !setup.options.sayPairs || drill.round === "speed") return;
    const { feedback, prompt, didOther } = drill;
    const isWrong = feedback?.id !== before?.feedback?.id && (feedback?.kind === "incorrect" || feedback?.kind === "timeout");
    const words: string[] = [];
    if (isWrong || (didOther && !before?.didOther)) words.push("DNF");
    if (prompt && prompt.number !== before?.prompt?.number) words.push([...prompt.letters].join(", "));
    if (words.length === 0) return;
    speech.cancel();
    const message = new SpeechSynthesisUtterance(words.join(". "));
    message.lang = "en-US";
    speech.speak(message);
  });
}
