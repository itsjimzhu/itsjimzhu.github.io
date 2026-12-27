/** Which picture of the cube he chose last. It is about this browser, so it is not in the database or a backup. */
export const LOOK_KEY = "smart-cube-trainer:picture";

export interface Look {
  view: "3d" | "flat";
  /** Whether the gyro turns the cube in 3D, if there is one. */
  follow: boolean;
}

/** `localStorage` can throw as soon as it is read. Anything unusable is left out. */
export function readLook(): Look {
  let saved: Partial<Record<keyof Look, unknown>> = {};
  try {
    saved = Object(JSON.parse(localStorage.getItem(LOOK_KEY) ?? "{}"));
  } catch {
    // The usual one.
  }
  return { view: saved.view === "flat" ? "flat" : "3d", follow: saved.follow !== false };
}

/** If the browser refuses, he only has to choose again next time. */
export function writeLook(look: Look): void {
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(look));
  } catch {
    // See above.
  }
}
