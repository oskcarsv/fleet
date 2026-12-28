import { randomUUID } from "node:crypto";
import type { ClipboardItem, ClipboardState } from "../../shared/types.ts";
import { HttpError } from "../lib/errors.ts";
import { checkClipboardText, takeClipboard, type Pasteboard } from "./pasteboard.ts";

const MAX_ITEMS = 25;

export class SharedClipboard {
  #items: ClipboardItem[] = [];
  #syncEnabled = false;
  /** Text that Fleet wrote or shared last, so that it does not come back. */
  #lastSeen = "";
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
      this.#lastSeen = text;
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
    }
    this.#syncEnabled = enabled;
    this.#onChange(this.state);
    return true;
  }

  async poll(sourceDevice: string): Promise<void> {
    if (!this.#syncEnabled || this.#polling) return;
    this.#polling = true;
    try {
      const seenBefore = this.#lastSeen;
      const { change } = await this.#pasteboard.inspect();
      if (change === this.#lastChange) return;
      // Private text is not even read. While the clipboard keeps changing, the
      // next poll tries again.
      const taken = await takeClipboard(this.#pasteboard, false).catch((error: unknown) => {
        if (!(error instanceof HttpError) || error.code === "clipboard_failed") throw error;
        return error.code === "clipboard_busy" ? null : { text: null };
      });
      // Something newer arrived, or sync was switched off, while we were reading.
      if (!taken || !this.#syncEnabled || this.#lastSeen !== seenBefore) return;
      this.#lastChange = change;
      if (!taken.text || taken.text === seenBefore) return;
      this.#lastSeen = taken.text;
      this.#add(taken.text, sourceDevice);
    } finally {
      this.#polling = false;
    }
  }

  #add(text: string, sourceDevice: string): void {
    const item = { id: randomUUID(), text, sourceDevice, updatedAt: new Date().toISOString() };
    this.#items = [item, ...this.#items.filter((other) => other.text !== text)].slice(0, MAX_ITEMS);
    this.#onChange(this.state);
  }
}
