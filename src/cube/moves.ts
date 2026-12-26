export const FACES = ["U", "R", "F", "D", "L", "B"] as const;
export type Face = (typeof FACES)[number];

/** What a smart cube sensor reports: one 90 degree outer-face turn. `'` is anticlockwise. */
export type QuarterTurn = Face | `${Face}'`;

/** One of the 18 outer-face moves. */
export type OuterMove = QuarterTurn | `${Face}2`;

export const OUTER_MOVES: readonly OuterMove[] = FACES.flatMap((face): OuterMove[] => [
  face,
  `${face}'`,
  `${face}2`,
]);

export function isOuterMove(text: string): text is OuterMove {
  return (OUTER_MOVES as readonly string[]).includes(text);
}

export function isQuarterTurn(text: string): text is QuarterTurn {
  return isOuterMove(text) && !text.endsWith("2");
}

export function invertMove(move: OuterMove): OuterMove {
  const face = move[0] as Face;
  if (move.endsWith("2")) return move;
  return move.endsWith("'") ? face : `${face}'`;
}
