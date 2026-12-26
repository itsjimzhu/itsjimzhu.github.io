/** What the Lab needs from the browser. Everything here is replaced in tests. */
import type { KPuzzle } from "../cube/state";
import { BluetoothCube } from "../device/bluetooth";
import type { Clock } from "../device/simulated";
import { hasLiveCube, hasUnsavedRecording, SmartCubeLab } from "./lab";
import { createMacStore } from "./macStore";

/** Wrapped, because browsers refuse these functions when called on another object. */
const clock: Clock = {
  now: () => performance.now(),
  setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
  clearTimeout: (id) => window.clearTimeout(id),
};

function saveFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The browser may still be reading it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function nextFrame(callback: () => void): () => void {
  const id = requestAnimationFrame(callback);
  return () => cancelAnimationFrame(id);
}

export interface OpenLab {
  lab: SmartCubeLab;
  /** Whether the page shown uses the cube. The screen is kept awake only then. True at first. */
  useScreen: (used: boolean) => void;
  close: () => void;
}

/** The real controller, which also follows the page being hidden, reloaded or closed. */
export function openLab(cube: KPuzzle): OpenLab {
  const lab = new SmartCubeLab({
    cube,
    clock,
    wallClock: () => new Date(),
    app: { version: __APP_VERSION__, commit: import.meta.env.VITE_BUILD_SHA ?? null },
    bluetoothSupported: "bluetooth" in navigator,
    createBluetoothCube: () => new BluetoothCube(),
    simulated: { batteryPercent: 80, gyro: { intervalMs: 20 } },
    mac: createMacStore(() => localStorage),
    saveFile,
    nextFrame,
  });
  const screen = keepAwake(lab);
  const stop = [followVisibility(lab), warnBeforeLosing(lab), screen.stop];
  return {
    lab,
    useScreen: screen.use,
    close() {
      for (const each of stop) each();
      lab.close();
    },
  };
}

function followVisibility(lab: SmartCubeLab): () => void {
  const update = () => lab.setHidden(document.hidden);
  update();
  document.addEventListener("visibilitychange", update);
  return () => document.removeEventListener("visibilitychange", update);
}

/** Before a reload, closing the tab or leaving the site. The browser chooses the words. */
function warnBeforeLosing(lab: SmartCubeLab): () => void {
  const warn = (event: BeforeUnloadEvent) => {
    if (hasUnsavedRecording(lab.getState())) event.preventDefault();
  };
  // Only while needed: browsers cannot keep a page ready for the back button with this.
  const update = () => {
    if (hasUnsavedRecording(lab.getState())) window.addEventListener("beforeunload", warn);
    else window.removeEventListener("beforeunload", warn);
  };
  const unsubscribe = lab.subscribe(update);
  return () => {
    unsubscribe();
    window.removeEventListener("beforeunload", warn);
  };
}

/**
 * Turning a cube does not count as using the phone, so the screen would go off. The
 * browser lets go of the lock when the page is hidden, and may refuse one, for example
 * with a low battery. The app works without it.
 */
function keepAwake(lab: SmartCubeLab): { use: (used: boolean) => void; stop: () => void } {
  if (!("wakeLock" in navigator)) return { use: () => {}, stop: () => {} };
  let lock: WakeLockSentinel | null = null;
  let asking = false;
  /** Until something changes, so as not to ask at every event. */
  let refused = false;
  let used = true;
  let closed = false;
  const wanted = () => {
    const state = lab.getState();
    return used && !closed && !document.hidden && (hasLiveCube(state) || state.recording.status === "recording");
  };
  const release = () => {
    const old = lock;
    lock = null;
    void old?.release().catch(() => {});
  };
  const update = () => {
    if (!wanted()) {
      refused = false;
      return release();
    }
    if (asking || refused || (lock && !lock.released)) return;
    asking = true;
    navigator.wakeLock
      .request("screen")
      .then(
        (given) => {
          lock = given;
          // The system can take it back, for example to save power. Do not fight over it.
          given.addEventListener("release", () => (refused ||= lock === given && !document.hidden));
        },
        () => void (refused = true),
      )
      .finally(() => {
        asking = false;
        if (!wanted()) release();
      });
  };
  const unsubscribe = lab.subscribe(update);
  document.addEventListener("visibilitychange", update);
  return {
    use(now) {
      used = now;
      update();
    },
    stop() {
      closed = true;
      unsubscribe();
      document.removeEventListener("visibilitychange", update);
      release();
    },
  };
}
