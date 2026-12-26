import type { Clock } from "../src/device/simulated";

/** Time moves only when a test says so. */
export class FakeClock implements Clock {
  #now: number;
  #nextId = 1;
  #timers = new Map<number, { at: number; callback: () => void }>();

  constructor(start = 0) {
    this.#now = start;
  }

  now = () => this.#now;

  setTimeout = (callback: () => void, delayMs: number) => {
    const id = this.#nextId++;
    this.#timers.set(id, { at: this.#now + Math.max(0, delayMs), callback });
    return id;
  };

  clearTimeout = (id: number) => void this.#timers.delete(id);

  get waiting(): number {
    return this.#timers.size;
  }

  /** Runs every timer that falls due, at its own time. */
  advance(ms: number) {
    const end = this.#now + ms;
    for (;;) {
      let next: [number, { at: number; callback: () => void }] | null = null;
      for (const entry of this.#timers) {
        if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry;
      }
      if (!next) break;
      this.#timers.delete(next[0]);
      this.#now = Math.max(this.#now, next[1].at);
      next[1].callback();
    }
    this.#now = end;
  }

  /** Moves time without running timers, as when the browser is busy or paused. */
  stall(ms: number) {
    this.#now += ms;
  }
}
