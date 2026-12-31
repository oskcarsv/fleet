import { HttpError } from "./errors.ts";

/** Allows each client a number of actions within a sliding window. */
export class RateLimit {
  readonly #max: number;
  readonly #windowMs: number;
  readonly #taken = new Map<string, number[]>();

  constructor(max: number, windowMs: number) {
    this.#max = max;
    this.#windowMs = windowMs;
  }

  /** Counts one action, or throws when there were too many. */
  take(client: string, now = performance.now()): void {
    for (const [key, times] of this.#taken) {
      const recent = times.filter((time) => now - time < this.#windowMs);
      if (recent.length) this.#taken.set(key, recent);
      else this.#taken.delete(key);
    }
    const times = this.#taken.get(client) ?? [];
    if (times.length >= this.#max) {
      throw new HttpError("Too many actions in a short time. Wait a minute.", "rate_limited", 429);
    }
    this.#taken.set(client, [...times, now]);
  }
}
