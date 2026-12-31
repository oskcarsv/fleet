import { access } from "node:fs/promises";
import { run } from "../lib/exec.ts";

const CLI_FALLBACK = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";

export async function tailscale(args: string[], timeoutMs: number) {
  try {
    return await run("tailscale", args, { timeoutMs });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await access(CLI_FALLBACK);
    return run(CLI_FALLBACK, args, { timeoutMs });
  }
}

/**
 * Tailscale numbers its users with 64 bits, more than a JavaScript number can hold. Numbers that
 * would be rounded become text, as two users must never look like the same one.
 */
export function parseTailscaleJson(text: string): unknown {
  const keep = (_key: string, value: unknown, context?: { source?: string }) =>
    typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)
      ? (context?.source ?? value)
      : value;
  return JSON.parse(text, keep);
}
