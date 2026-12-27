/**
 * What is wrong with saved data or a backup, in the user's words. The checks in src/storage/
 * say where in the file it is, such as "algorithms[1].text", which only helps a programmer.
 */
import { pairLetters, type Lettering } from "../../algs/lettering";
import { pairOf } from "../../storage/cases";
import type { SettingName } from "../../storage/types";

const RECORDS = { algorithms: "Algorithm", sessions: "Practice session", attempts: "Attempt", solves: "Solve" } as const;
const SETTINGS: Record<SettingName, string> = {
  edgeBuffer: "The edge buffer is damaged.",
  cornerBuffer: "The corner buffer is damaged.",
  lettering: "The letters are damaged.",
  hold: "The solving orientation is damaged.",
};
const NOT_A_PAIR = "something other than one 3-cycle through the buffer";

/** One that is in words already stays as it is. */
export function plainProblem(problem: string, lettering: Lettering): string {
  const lettersOf = (name: string) => {
    const pair = pairOf(name);
    return pair ? pairLetters(lettering, pair) : name;
  };

  const inRecord = /^(algorithms|sessions|attempts|solves)\[(\d+)\](\S*) (.*)$/s.exec(problem);
  if (inRecord) {
    const [, kind, index, field, what] = inRecord;
    const which = `${RECORDS[kind as keyof typeof RECORDS]} ${Number(index) + 1}`;
    if (kind === "algorithms" && (field === ".text" || field === ".faceTurns")) {
      const does = /^do(?:es)? (.+), not (\S+)\.$/.exec(what);
      if (does) return `${which} does ${does[1] === NOT_A_PAIR ? "something else than" : `${lettersOf(does[1])}, not`} ${lettersOf(does[2])}.`;
      if (what.startsWith("cannot be read")) return `${which} ${what}`;
    }
    return `${which} is damaged.`;
  }

  const setting = /^(?:settings\.)?(edgeBuffer|cornerBuffer|lettering|hold)\b/.exec(problem);
  if (setting) return SETTINGS[setting[1] as SettingName];
  if (/^(The file|settings|settingsChosen|algorithms|sessions|attempts|solves)\b/.test(problem)) return "This backup is damaged or not complete.";

  const twice = /^Algorithm \S+ is a second (main algorithm|copy of the same algorithm) for (\S+)\.$/.exec(problem);
  if (twice) return `${lettersOf(twice[2])} has ${twice[1] === "main algorithm" ? "two main algorithms" : "the same algorithm twice"}.`;
  if (/^Attempt \S+ belongs to/.test(problem)) return "An attempt belongs to a practice session that is damaged or missing.";
  if (/^Attempt \S+ has an algorithm/.test(problem)) return "An attempt has an algorithm for another pair.";
  return problem;
}
