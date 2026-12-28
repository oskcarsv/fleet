import { randomUUID } from "node:crypto";
import type { ClipboardItem, ClipboardState } from "../shared/types.ts";
import { SecurityError } from "../shared/security.ts";
import { run } from "./exec.ts";

export const MAX_CLIPBOARD_BYTES = 1024 * 1024;
const MAX_ITEMS = 25;

// Password managers mark secrets with these pasteboard types.
const IS_PRIVATE = `ObjC.import("AppKit");
ObjC.deepUnwrap($.NSPasteboard.generalPasteboard.types)
  .some((t) => /^org\\.nspasteboard\\.(Concealed|Transient)Type$|com\\.agilebits/.test(t))`;

export interface Pasteboard {
  read(): Promise<string>;
  write(text: string): Promise<void>;
  isPrivate(): Promise<boolean>;
}

export const macPasteboard: Pasteboard = {
  async read() {
    return (await run("pbpaste", [], { maxBytes: 4 * MAX_CLIPBOARD_BYTES })).stdout;
  },
  async write(text) {
    await run("pbcopy", [], { input: text });
  },
  async isPrivate() {
    const result = await run("osascript", ["-l", "JavaScript", "-e", IS_PRIVATE]);
    return result.stdout.trim() !== "false"; // When unsure, do not share.
  },
};

export class SharedClipboard {
  #items: ClipboardItem[] = [];
  #syncEnabled = false;
  #lastSeen = "";
  #polling = false;
  readonly #pasteboard: Pasteboard;
  readonly #onChange: (state: ClipboardState) => void;

  constructor(pasteboard: Pasteboard, onChange: (state: ClipboardState) => void) {
    this.#pasteboard = pasteboard;
    this.#onChange = onChange;
  }

  get state(): ClipboardState {
    return { items: this.#items, macSyncEnabled: this.#syncEnabled };
  }

  async set(text: unknown, sourceDevice: string): Promise<void> {
    if (typeof text !== "string" || text === "") {
      throw new SecurityError("Clipboard text is empty", "invalid_clipboard", 400);
    }
    if (Buffer.byteLength(text) > MAX_CLIPBOARD_BYTES) {
      throw new SecurityError("Clipboard text is over 1 MB", "clipboard_too_large", 413);
    }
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

  async setSync(enabled: boolean): Promise<void> {
    // What was copied before sync was switched on stays private.
    if (enabled && !this.#syncEnabled) this.#lastSeen = await this.#pasteboard.read();
    this.#syncEnabled = enabled;
    this.#onChange(this.state);
  }

  async poll(sourceDevice: string): Promise<void> {
    if (!this.#syncEnabled || this.#polling) return;
    this.#polling = true;
    try {
      const seenBefore = this.#lastSeen;
      const text = await this.#pasteboard.read();
      if (text === seenBefore || text === "") return;
      const isPrivate = await this.#pasteboard.isPrivate();
      // Something newer arrived, or sync was switched off, while we were reading.
      if (!this.#syncEnabled || this.#lastSeen !== seenBefore) return;
      this.#lastSeen = text;
      if (!isPrivate && Buffer.byteLength(text) <= MAX_CLIPBOARD_BYTES) this.#add(text, sourceDevice);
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
