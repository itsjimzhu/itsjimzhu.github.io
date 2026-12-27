/**
 * Saves one session and its attempts, one after another in their order. If saving fails, the
 * attempts wait here and are tried again with the next one, or when the user asks.
 */
import { StorageError } from "../../storage/database";
import { addAttempt, endSession, startSession } from "../../storage/history";
import type { Session } from "../../storage/types";
import type { AttemptRecord } from "../../training/session";
import type { SavingView } from "../practiceTypes";

type NewSession = Omit<Session, "id" | "endedAt">;

export class Saver {
  #db: IDBDatabase;
  /** Called when the first attempt is saved. Only then is it certain which cube is used. */
  #session: () => NewSession;
  #onChange: () => void;
  /** Null until the first attempt is saved, so a session without any leaves nothing behind. */
  #id: string | null = null;
  #waiting: AttemptRecord[] = [];
  #endedAt: string | null = null;
  #ended = false;
  #busy: Promise<void> | null = null;
  #problem: string | null = null;
  #lost = 0;

  constructor(db: IDBDatabase, session: () => NewSession, onChange: () => void) {
    this.#db = db;
    this.#session = session;
    this.#onChange = onChange;
  }

  get view(): SavingView {
    return { problem: this.#problem, waiting: this.#problem === null ? 0 : this.#waiting.length, lost: this.#lost };
  }

  add(record: AttemptRecord): void {
    this.#waiting.push(record);
    this.save();
  }

  /** After the last attempt. */
  end(endedAt: string): void {
    this.#endedAt = endedAt;
    this.save();
  }

  /** Saves what is waiting. Never rejects. */
  save(): Promise<void> {
    this.#busy ??= this.#run().finally(() => {
      this.#busy = null;
      // Something may have come while the last one was being saved.
      if (this.#problem === null && (this.#waiting.length > 0 || this.#mustEnd)) void this.save();
    });
    return this.#busy;
  }

  get #mustEnd(): boolean {
    return this.#endedAt !== null && this.#id !== null && !this.#ended;
  }

  async #run(): Promise<void> {
    try {
      while (this.#waiting.length > 0) {
        this.#id ??= (await startSession(this.#db, this.#session())).id;
        try {
          await addAttempt(this.#db, { ...this.#waiting[0], sessionId: this.#id });
        } catch (error) {
          // The browser works, but this one is refused, and would be every time.
          if (!(error instanceof StorageError && error.code === "invalid")) throw error;
          this.#lost += 1;
        }
        this.#waiting.shift();
      }
      if (this.#mustEnd) {
        await endSession(this.#db, this.#id!, this.#endedAt!);
        this.#ended = true;
      }
      this.#problem = null;
    } catch (error) {
      this.#problem = error instanceof StorageError ? error.message : new StorageError("failed").message;
    }
    this.#onChange();
  }
}
