import { useRef, useSyncExternalStore } from "react";
import type { LabController, LabState } from "../../app/types";

/** Same items one level down, so a copied slice does not count as a change. */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.is(a[key as keyof typeof a], b[key as keyof typeof b]));
}

/**
 * Renders again only when the selected part changes. Gyro samples change `LabState`
 * many times a second, so select the smallest part that is needed.
 */
export function useLab<T>(lab: LabController, select: (state: LabState) => T): T {
  const last = useRef<{ value: T } | null>(null);
  return useSyncExternalStore(lab.subscribe, () => {
    const value = select(lab.getState());
    if (!last.current || !shallowEqual(last.current.value, value)) last.current = { value };
    return last.current.value;
  });
}
