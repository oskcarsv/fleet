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
