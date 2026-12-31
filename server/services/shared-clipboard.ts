import { randomUUID } from "node:crypto";
import type { ClipboardItem, ClipboardState } from "../../shared/types.ts";
import { HttpError } from "../lib/errors.ts";
import { checkClipboardText, takeClipboard, type Pasteboard } from "./pasteboard.ts";

const MAX_ITEMS = 25;
/** For all items together, as they are sent. Every client gets the whole list with each change. */
const MAX_BYTES = 2 * 1024 * 1024;

export class SharedClipboard {
  #items: ClipboardItem[] = [];
  #syncEnabled = false;
  /** Text that Fleet wrote to the pasteboard and has not met there yet, so that it does not come back. */
  #written = "";
  #lastChange = "";
  #polling = false;
  #syncRequest = 0;
  readonly #pasteboard: Pasteboard;
  readonly #onChange: (state: ClipboardState) => void;

  constructor(pasteboard: Pasteboard, onChange: (state: ClipboardState) => void) {
    this.#pasteboard = pasteboard;
    this.#onChange = onChange;
  }

  get state(): ClipboardState {
    return { items: this.#items, macSyncEnabled: this.#syncEnabled };
  }

  async set(raw: unknown, sourceDevice: string): Promise<void> {
    const text = checkClipboardText(raw);
    this.#add(text, sourceDevice);
    if (this.#syncEnabled) {
      this.#written = text;
      await this.#pasteboard.write(text);
    }
  }

  clear(): void {
    this.#items = [];
    this.#onChange(this.state);
  }

  /** False when a newer request replaced this one while it was waiting. */
  async setSync(enabled: boolean): Promise<boolean> {
    const request = ++this.#syncRequest;
    if (enabled && !this.#syncEnabled) {
      // What was copied before sync was switched on stays private.
      const { change } = await this.#pasteboard.inspect();
      if (request !== this.#syncRequest) return false;
      this.#lastChange = change;
      this.#written = "";
    }
    this.#syncEnabled = enabled;
    this.#onChange(this.state);
    return true;
  }

  async poll(sourceDevice: string): Promise<void> {
    if (!this.#syncEnabled || this.#polling) return;
    this.#polling = true;
    try {
      const written = this.#written;
      const request = this.#syncRequest;
      const { change } = await this.#pasteboard.inspect();
      if (request !== this.#syncRequest || change === this.#lastChange) return;
      // Private text is not even read. While the clipboard keeps changing, the
      // next poll tries again.
      const taken = await takeClipboard(this.#pasteboard, false).catch((error: unknown) => {
        if (!(error instanceof HttpError) || error.code === "clipboard_failed") throw error;
        return error.code === "clipboard_busy" ? null : { text: null };
      });
      // Something newer arrived, or sync was switched, while we were reading. After
      // switching it off and on again, this could be what was copied in between.
      if (!taken || request !== this.#syncRequest || this.#written !== written) return;
      this.#lastChange = change;
      this.#written = "";
      if (!taken.text || taken.text === written) return;
      this.#add(taken.text, sourceDevice);
    } finally {
      this.#polling = false;
    }
  }

  #add(text: string, sourceDevice: string): void {
    const item = { id: randomUUID(), text, sourceDevice, updatedAt: new Date().toISOString() };
    let bytes = 0;
    this.#items = [item, ...this.#items.filter((other) => other.text !== text)]
      .slice(0, MAX_ITEMS)
      // The newest one stays in any case.
      .filter((kept) => (bytes += Buffer.byteLength(JSON.stringify(kept))) <= MAX_BYTES || kept === item);
    this.#onChange(this.state);
  }
}
