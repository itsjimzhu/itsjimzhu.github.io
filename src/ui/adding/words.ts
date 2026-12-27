/** What the screens for adding an algorithm say about what was done. */
import type { AddPair, Stage } from "../../app/addingTypes";
import { many } from "../practice/words";

export const cycleOf = ({ buffer, first, second }: AddPair) => `${buffer} → ${first} → ${second}`;

const and = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const counted = (parts: readonly (readonly [number, string])[]) => and(parts.filter(([count]) => count > 0).map(([count, thing]) => many(count, thing)));

/** Why it is not a pair, and what to do. */
export function otherWords({ does, buffers }: Extract<Stage, { name: "other" }>): { title: string; what: string; next: string } {
  switch (does.kind) {
    case "nothing":
      return { title: "Nothing changed", what: "Every piece is back where it was.", next: "Do the algorithm once, then tap Done." };
    case "misses-buffer": {
      const { pieces, cycle } = does;
      const buffer = buffers[pieces];
      return {
        title: `Not from ${buffer}`,
        what: `This cycles three ${pieces}s, ${cycle.join(" → ")}, but not your buffer ${buffer}.`,
        next: "Check your solving orientation, then do it again.",
      };
    }
    case "in-place": {
      const { twistedCorners, flippedEdges } = does;
      // There are never fewer than two of a kind.
      const turned = [twistedCorners.length > 0 && `${and(twistedCorners)} are twisted`, flippedEdges.length > 0 && `${and(flippedEdges)} are flipped`];
      return { title: "Not a pair", what: `Every piece is in its place, but ${turned.filter(Boolean).join(", and ")}.`, next: "Do the algorithm again." };
    }
    case "other":
      return {
        title: "Not a pair",
        what: `This changes ${counted([[does.corners, "corner"], [does.edges, "edge"]])}. A pair changes three of one kind.`,
        next: "Do the whole algorithm again, then tap Done.",
      };
  }
}
