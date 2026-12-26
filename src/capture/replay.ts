import { callSafely, EventDelivery } from "../device/delivery";
import type { Clock } from "../device/simulated";
import type {
  CommandResult,
  ConnectionStatus,
  ConnectOptions,
  CubeCommand,
  DeviceEvent,
  DeviceInfo,
} from "../device/types";
import type { CaptureFile, Playback, ReplayDevice, ReplaySpeed } from "./types";

/** How often `positionMs` is updated while no event is due, in real time. */
const TICK_MS = 100;

/**
 * See `ReplayDevice`. `play()` delivers any event that is already due before it returns.
 *
 * Listeners get the capture's own events, not copies, so they must not change them.
 */
export class CaptureReplay implements ReplayDevice {
  readonly kind = "replay";
  readonly name = null;
  #clock: Clock;
  #device: DeviceInfo | null;
  #events: readonly DeviceEvent[];
  /** When each event is due, in recorded time from the start. Never goes down. */
  #dueMs: number[] = [];
  #status: ConnectionStatus = "disconnected";
  #info: DeviceInfo | null = null;
  #used = false;
  #playback: Playback;
  #notified: Playback;
  /** While playing, the recorded time was `positionMs` when the clock said `hostMs`. */
  #anchor = { positionMs: 0, hostMs: 0 };
  #timer: number | null = null;
  #running = false;
  #delivery = new EventDelivery();
  #watchers = new Set<{ listener: () => void }>();

  constructor(capture: CaptureFile, clock: Clock) {
    this.#clock = clock;
    this.#device = capture.device;
    this.#events = capture.events;
    let latestMs = capture.startedAtHostMs;
    for (const { hostReceivedMs } of capture.events) {
      latestMs = Math.max(latestMs, hostReceivedMs);
      this.#dueMs.push(latestMs - capture.startedAtHostMs);
    }
    this.#playback = this.#notified = {
      status: "paused",
      speed: 1,
      position: 0,
      eventCount: capture.events.length,
      positionMs: 0,
      durationMs: Math.max(latestMs, capture.endedAtHostMs) - capture.startedAtHostMs,
    };
  }

  get status(): ConnectionStatus {
    return this.#status;
  }

  get info(): DeviceInfo | null {
    return this.#info;
  }

  get playback(): Playback {
    return this.#playback;
  }

  async connect({ signal }: ConnectOptions = {}): Promise<void> {
    if (signal?.aborted) throw new DOMException("Connecting was cancelled.", "AbortError");
    if (this.#used) throw new Error("A replay cannot reconnect. Make a new one to start again.");
    this.#used = true;
    this.#status = "connected";
    this.#info = this.#device;
  }

  async disconnect(): Promise<void> {
    this.pause();
    this.#status = "disconnected";
    this.#info = null;
  }

  async send(_command: CubeCommand): Promise<CommandResult> {
    return { status: "unsupported" };
  }

  subscribe(listener: (event: DeviceEvent) => void): () => void {
    return this.#delivery.subscribe(listener);
  }

  subscribePlayback(listener: () => void): () => void {
    const entry = { listener };
    this.#watchers.add(entry);
    return () => void this.#watchers.delete(entry);
  }

  play(): void {
    if (this.#status !== "connected" || this.#playback.status !== "paused") return;
    this.#anchor = { positionMs: this.#playback.positionMs, hostMs: this.#clock.now() };
    this.#change({ status: "playing" });
    this.#run();
  }

  pause(): void {
    if (this.#playback.status !== "playing") return;
    this.#stopTimer();
    // During delivery the position is that of the current event, even if we are late.
    this.#change({ status: "paused", ...(!this.#running && { positionMs: this.#reachedMs() }) });
  }

  setSpeed(speed: ReplaySpeed): void {
    if (speed === this.#playback.speed) return;
    this.#anchor = { positionMs: this.#targetMs(), hostMs: this.#clock.now() };
    this.#change({ speed });
    if (!this.#running) this.#schedule();
  }

  /** Delivers everything due, one event at a time, then waits for the next. */
  #run(): void {
    // A listener called `play()`: the loop below, further up the stack, carries on.
    if (this.#running) return;
    this.#running = true;
    while (this.#playback.status === "playing") {
      const { position, durationMs } = this.#playback;
      const due = this.#nextDueMs();
      if (position < this.#events.length && due <= this.#targetMs()) {
        this.#deliver(position, due);
        continue;
      }
      const positionMs = this.#reachedMs();
      const finished = position === this.#events.length && positionMs >= durationMs;
      this.#change({ positionMs, ...(finished && { status: "finished" }) });
      break;
    }
    this.#running = false;
    this.#schedule();
  }

  #deliver(position: number, dueMs: number): void {
    const event = this.#events[position];
    if (event.type === "connection" || event.type === "info") this.#info = event.info;
    // Listeners to `playback` hear about it afterwards, so they cannot pause before
    // an event that already counts as delivered.
    this.#playback = {
      ...this.#playback,
      position: position + 1,
      positionMs: Math.max(this.#playback.positionMs, dueMs),
    };
    this.#delivery.send(event);
    this.#notify();
  }

  #schedule(): void {
    this.#stopTimer();
    if (this.#playback.status !== "playing") return;
    const waitMs = (this.#nextDueMs() - this.#targetMs()) / this.#playback.speed;
    // Browsers cut off fractions, which would wake us just too early.
    const delayMs = Math.max(0, Math.min(TICK_MS, Math.ceil(waitMs)));
    this.#timer = this.#clock.setTimeout(() => {
      this.#timer = null;
      this.#run();
    }, delayMs);
  }

  #stopTimer(): void {
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** The end counts as the last thing to wait for. */
  #nextDueMs(): number {
    return this.#dueMs[this.#playback.position] ?? this.#playback.durationMs;
  }

  /** Where playing should have got to by now, if no timer were ever late. */
  #targetMs(): number {
    const { positionMs, hostMs } = this.#anchor;
    return positionMs + (this.#clock.now() - hostMs) * this.#playback.speed;
  }

  /** The same, but not past an event still to be delivered, and never backwards. */
  #reachedMs(): number {
    return Math.max(this.#playback.positionMs, Math.min(this.#targetMs(), this.#nextDueMs()));
  }

  #change(changes: Partial<Playback>): void {
    this.#playback = { ...this.#playback, ...changes };
    this.#notify();
  }

  #notify(): void {
    if (this.#notified === this.#playback) return;
    this.#notified = this.#playback;
    for (const entry of [...this.#watchers]) {
      if (this.#watchers.has(entry)) callSafely(entry.listener);
    }
  }
}
