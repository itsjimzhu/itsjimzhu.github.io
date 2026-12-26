import type { DeviceEvent } from "./types";

type Listener = (event: DeviceEvent) => void;

/**
 * Hands events to listeners. If a listener causes another event, it waits until
 * everyone has had the current one, so all listeners see the same order. An error
 * thrown by a listener is reported as uncaught, but does not stop the others.
 */
export class EventDelivery {
  #listeners = new Set<{ listener: Listener }>();
  #waiting: DeviceEvent[] = [];
  #delivering = false;

  subscribe(listener: Listener): () => void {
    const entry = { listener };
    this.#listeners.add(entry);
    return () => void this.#listeners.delete(entry);
  }

  send(event: DeviceEvent): void {
    this.#waiting.push(event);
    if (this.#delivering) return;
    this.#delivering = true;
    for (let next = this.#waiting.shift(); next; next = this.#waiting.shift()) {
      for (const entry of [...this.#listeners]) {
        if (this.#listeners.has(entry)) callSafely(entry.listener, next);
      }
    }
    this.#delivering = false;
  }
}

/** Calls a listener. If it throws, the error surfaces separately, as in a browser event. */
export function callSafely<Args extends unknown[]>(listener: (...args: Args) => void, ...args: Args): void {
  try {
    listener(...args);
  } catch (error) {
    queueMicrotask(() => {
      throw error;
    });
  }
}
