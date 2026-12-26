import type { Settings } from "../../app/libraryTypes";
import type { Face } from "../../cube/moves";

type Hold = Settings["hold"];

/** Each colour by its face letter, in the usual colour scheme. */
export const COLOURS: Record<Face, string> = { U: "White", F: "Green", R: "Red", B: "Blue", L: "Orange", D: "Yellow" };
const OPPOSITE: Record<Face, Face> = { U: "D", D: "U", F: "B", B: "F", R: "L", L: "R" };

export const canBeInFront = (top: Face, front: Face) => front !== top && front !== OPPOSITE[top];

export const holdText = ({ top, front }: Hold) => `${COLOURS[top].toLowerCase()} on top and ${COLOURS[front].toLowerCase()} in front`;
