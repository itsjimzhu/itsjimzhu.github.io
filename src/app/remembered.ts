/** Small choices that are about this browser, so they are not in the database or a backup. */

/** `localStorage` can throw as soon as it is read. Anything unusable is left out. */
export function recall<T extends string>(key: string, of: readonly T[], otherwise: T): T {
  try {
    return of.find((each) => each === localStorage.getItem(key)) ?? otherwise;
  } catch {
    return otherwise;
  }
}

/** If the browser refuses, he only has to choose again next time. */
export function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // See above.
  }
}
