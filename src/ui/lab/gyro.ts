/** The Lab's gyro samples, for parts that must not render again for each one. */
import { useEffect, useRef, useState } from "react";
import type { LabController } from "../../app/types";
import type { GyroEvent } from "../../device/types";
import type { CubeMotion } from "../cube/motion";

/** Samples closer together than this are one look at the cube. See `GyroEvent`. */
const PAIR_MS = 15;
/** Samples normally come many times a second. */
export const GYRO_STOPPED_MS = 1000;

/** Gives the cube in the picture the first sample of each pair, until the returned function is called. */
export function feedGyro(lab: LabController, motion: CubeMotion): () => void {
  let lastSeen: GyroEvent | null | undefined;
  let taken: number | null = null;
  const look = () => {
    const { gyro, log, connection } = lab.getState();
    if (gyro === lastSeen) return;
    if (!gyro) {
      lastSeen = null;
      taken = null;
      return motion.lost();
    }
    // Several can arrive before the screen hears of them, so the latest one alone is not enough.
    // Those from before it started, or from before the connection was lost, say nothing about now.
    const fresh = lastSeen ? log.gyro.slice(log.gyro.lastIndexOf(lastSeen) + 1) : [];
    lastSeen = gyro;
    const now = performance.now();
    for (const { quaternion, hostReceivedMs } of fresh.length > 0 ? fresh : [gyro]) {
      const gap = taken === null ? Infinity : hostReceivedMs - taken;
      if (gap >= 0 && gap <= PAIR_MS) continue;
      taken = hostReceivedMs;
      // A replay has its old times, and its own speed. Then what counts is when it arrives.
      const live = connection.kind !== "replay" && hostReceivedMs <= now && now - hostReceivedMs < GYRO_STOPPED_MS;
      motion.sample(quaternion, live ? hostReceivedMs : now);
    }
  };
  look();
  return lab.subscribe(look);
}

/** Whether there is a gyro, and whether it still sends. Changes only when that does. */
export function useGyroStatus(lab: LabController): "none" | "on" | "stopped" {
  const [status, setStatus] = useState<"none" | "on" | "stopped">(() => (lab.getState().gyro ? "on" : "none"));
  useEffect(() => {
    let last: GyroEvent | null | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let told: typeof status | null = null;
    // React may render once more even for the same value.
    const tell = (now: typeof status) => {
      if (now !== told) setStatus((told = now));
    };
    const look = () => {
      const { gyro } = lab.getState();
      if (gyro === last) return;
      last = gyro;
      clearTimeout(timer);
      tell(gyro ? "on" : "none");
      if (gyro) timer = setTimeout(() => tell("stopped"), GYRO_STOPPED_MS);
    };
    look();
    const stop = lab.subscribe(look);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [lab]);
  return status;
}

/** Keeps an element's text up to date by itself, without rendering. Give it no children. */
export function useLiveText<E extends HTMLElement>(lab: LabController, text: () => string) {
  const element = useRef<E>(null);
  const write = useRef(text);
  write.current = text;
  useEffect(() => {
    const look = () => {
      const now = write.current();
      if (element.current && element.current.textContent !== now) element.current.textContent = now;
    };
    look();
    return lab.subscribe(look);
  });
  return element;
}
