import type { Client } from "./trust.ts";

interface Session {
  client: Client;
  end: () => void;
}

/** Open connections and running transfers, so that they can end with the trust in their device. */
export class Sessions {
  readonly #open = new Set<Session>();

  /** Returns what to call when the session is over. */
  add(client: Client, end: () => void): () => void {
    const session = { client, end };
    this.#open.add(session);
    return () => void this.#open.delete(session);
  }

  get clients(): Client[] {
    return [...this.#open].map(({ client }) => client);
  }

  endWhere(matches: (client: Client) => boolean): void {
    for (const session of [...this.#open]) {
      if (!matches(session.client)) continue;
      this.#open.delete(session);
      session.end();
    }
  }
}
