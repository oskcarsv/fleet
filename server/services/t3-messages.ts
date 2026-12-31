import { join } from "node:path";
import type { T3MessageRequest, T3State } from "../../shared/types.ts";
import { config } from "../lib/config.ts";
import { HttpError } from "../lib/errors.ts";
import { run, type RunResult } from "../lib/exec.ts";

const MAX_CHARACTERS = 20_000;
const TIMEOUT_MS = 60_000;

export function parseMessageRequest(body: unknown): T3MessageRequest {
  const { threadId, text, confirm } = (body ?? {}) as Partial<Record<keyof T3MessageRequest, unknown>>;
  if (confirm !== true) {
    throw new HttpError("Sending a message must be confirmed", "confirmation_required", 400);
  }
  // A leading dash would be read by the t3 command as an option.
  if (typeof threadId !== "string" || !/^[\w][\w:%.-]{0,511}$/.test(threadId)) {
    throw new HttpError("Invalid thread", "invalid_thread", 400);
  }
  if (typeof text !== "string" || !text.trim()) {
    throw new HttpError("The message is empty", "invalid_message", 400);
  }
  if (text.length > MAX_CHARACTERS) {
    throw new HttpError("The message is too long", "too_large", 413);
  }
  return { threadId, text, confirm };
}

/**
 * Sends a message through T3 Code's own command, which signs in to the local
 * server for that one call. Fleet never holds a T3 Code credential. The text
 * goes through standard input, so other programs cannot see it in the
 * process list.
 */
export async function sendT3Message(
  { threadId, text }: Pick<T3MessageRequest, "threadId" | "text">,
  /** The threads that Fleet lists. Others are refused. */
  { threads }: T3State,
  home = config.t3Home,
): Promise<void> {
  if (!threads.some((thread) => thread.id === threadId)) {
    throw new HttpError("That thread is not in the list", "thread_missing", 404);
  }
  let result: RunResult;
  try {
    result = await run(
      join(home, "bin", "t3"),
      ["thread", "send", "--base-dir", home, "--json", threadId, "-"],
      { input: text, timeoutMs: TIMEOUT_MS },
    );
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "EACCES") {
      throw new HttpError("The t3 command is not installed on this Mac", "t3_missing", 404);
    }
    // Too late, or too much output: the message may have arrived.
    throw new HttpError(
      "T3 Code did not confirm the message. Check the thread before you send it again.",
      "t3_unconfirmed",
      504,
    );
  }
  if (result.code === 0) return;
  const reason = result.stderr + result.stdout;
  if (/No running T3 Code server|Could not reach the T3 Code server/.test(reason)) {
    throw new HttpError("T3 Code is not running", "t3_unavailable", 503);
  }
  if (/is waiting on .*question/.test(reason)) {
    throw new HttpError("This thread asks something that only T3 Code can answer", "t3_question", 409);
  }
  // Its words may quote the message, so they stay out of the log.
  console.error(`t3: the t3 command failed with code ${result.code}`);
  throw new HttpError("T3 Code did not accept the message", "t3_failed", 502);
}
