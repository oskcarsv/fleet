import type { FleetDevice, MacClipboard } from "../../shared/types.ts";
import { HttpError } from "../lib/errors.ts";
import { shellQuote } from "../lib/exec.ts";
import { runOn } from "../lib/ssh.ts";

const MAX_CLIPBOARD_BYTES = 1024 * 1024;

// Password managers mark secrets with these pasteboard types. The change count
// tells whether something else was copied in the meantime.
const INSPECT = `ObjC.import("AppKit");
const board = $.NSPasteboard.generalPasteboard;
const concealed = (ObjC.deepUnwrap(board.types) || [])
  .some((t) => /^org\\.nspasteboard\\.(Concealed|Transient)Type$|com\\.agilebits/.test(t));
board.changeCount + " " + concealed`;

// The text comes from stdin: arguments are visible to every process.
const WRITE_CONCEALED = `ObjC.import("AppKit");
const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const text = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding);
const board = $.NSPasteboard.generalPasteboard;
board.clearContents;
board.setStringForType("", "org.nspasteboard.ConcealedType") &&
  board.setStringForType(text, "public.utf8-plain-text")`;

export interface Pasteboard {
  read(): Promise<string>;
  write(text: string, concealed?: boolean): Promise<void>;
  /** Looks at the types only, never at the content. */
  inspect(): Promise<{ change: string; concealed: boolean }>;
}

/** The pasteboard of the host or, over SSH, of the other Mac. */
export function pasteboardOf(device: Pick<FleetDevice, "isHost"> & Partial<FleetDevice>): Pasteboard {
  const execute = async (script: string, input?: string) => {
    const result = await runOn(
      device as FleetDevice,
      `LC_ALL=en_US.UTF-8; export LC_ALL; ${script}`,
      15_000,
      input,
    );
    if (result.code !== 0) {
      throw new HttpError("The Mac did not give access to its clipboard", "clipboard_failed", 502);
    }
    return result.stdout;
  };
  const jxa = (script: string) => `osascript -l JavaScript -e ${shellQuote(script)}`;
  return {
    read: () => execute("pbpaste"),
    async write(text, concealed = false) {
      const output = await execute(concealed ? jxa(WRITE_CONCEALED) : "pbcopy", text);
      if (concealed && output.trim() !== "true") {
        throw new HttpError("The Mac did not accept the text", "clipboard_failed", 502);
      }
    },
    async inspect() {
      const match = /^(\d+) (true|false)$/.exec((await execute(jxa(INSPECT))).trim());
      // When unsure, do not share.
      return { change: match?.[1] ?? "", concealed: match?.[2] !== "false" };
    },
  };
}

export const macPasteboard = pasteboardOf({ isHost: true });

export function checkClipboardText(text: unknown): string {
  if (typeof text !== "string" || text === "") {
    throw new HttpError("Clipboard text is empty", "invalid_clipboard", 400);
  }
  if (Buffer.byteLength(text) > MAX_CLIPBOARD_BYTES) {
    throw new HttpError("Clipboard text is over 1 MB", "clipboard_too_large", 413);
  }
  return text;
}

/** One reading on request. Concealed text is not even read without permission. */
export async function takeClipboard(pasteboard: Pasteboard, allowConcealed: boolean): Promise<MacClipboard> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { change, concealed } = await pasteboard.inspect();
    if (concealed && !allowConcealed) return { text: null, concealed };
    const text = await pasteboard.read();
    // Something copied in between could be private, or be marked a moment late.
    const after = await pasteboard.inspect();
    if (after.change !== change || after.concealed !== concealed) continue;
    return { text: text === "" ? null : checkClipboardText(text), concealed };
  }
  throw new HttpError("The clipboard is changing. Try again.", "clipboard_busy", 409);
}
