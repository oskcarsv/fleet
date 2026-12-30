import type { FleetDevice, TmuxKillRequest } from "../../shared/types.ts";
import { HttpError } from "../lib/errors.ts";
import { shellQuote } from "../lib/exec.ts";
import { runOn } from "../lib/ssh.ts";
import { parseSessionName } from "./terminal.ts";

export function parseKillRequest(body: unknown): { deviceId: string; session: string } {
  const { deviceId, session, confirm } = (body ?? {}) as Partial<Record<keyof TmuxKillRequest, unknown>>;
  if (confirm !== true) {
    throw new HttpError("Killing a session must be confirmed", "confirmation_required", 400);
  }
  const name = typeof session === "string" ? parseSessionName(session) : null;
  if (!name) throw new HttpError("Invalid tmux session name", "invalid_session", 400);
  if (typeof deviceId !== "string") throw new HttpError("Unknown device", "unknown_device", 400);
  return { deviceId, session: name };
}

export async function killTmuxSession(device: FleetDevice, session: string): Promise<void> {
  // "=" matches the whole name. Without it tmux also accepts the start of one.
  const result = await runOn(device, `tmux kill-session -t ${shellQuote(`=${session}`)}`);
  if (result.code === 0) return;
  if (result.code === 127)
    throw new HttpError(`tmux is not installed on ${device.name}`, "tmux_missing", 404);
  if (/can't find session|no server running|error connecting/.test(result.stderr)) {
    throw new HttpError("That session has already ended", "session_missing", 404);
  }
  throw new HttpError(`tmux failed on ${device.name}`, "tmux_failed", 502);
}
