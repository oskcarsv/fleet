import { setTimeout as delay } from "node:timers/promises";
import type { ActionResponse, AgentStopRequest, CodingAgentSession } from "../../shared/types.ts";
import { isProcess, readProcesses, runsFleet } from "../collectors/agents/processes.ts";
import { HttpError } from "../lib/errors.ts";

/** How long a process that did not stop when asked may be ended by force. */
const FORCE_MS = 10 * 60_000;

/** What this service needs from the Mac. Tests replace it. */
export interface ProcessSystem {
  processes: typeof readProcesses;
  kill: (pid: number, signal: "SIGTERM" | "SIGKILL") => void;
}

export function parseStopRequest(body: unknown): AgentStopRequest {
  const { id, force, confirm, stopThreads } = (body ?? {}) as Partial<
    Record<keyof AgentStopRequest, unknown>
  >;
  if (confirm !== true) {
    throw new HttpError("Stopping a process must be confirmed", "confirmation_required", 400);
  }
  if (
    typeof id !== "string" ||
    !/^[1-9]\d{0,9}-\d{1,12}-[0-9a-f]{16}$/.test(id) ||
    typeof force !== "boolean"
  ) {
    throw new HttpError("Invalid request to stop a process", "invalid_process", 400);
  }
  return { id, force, confirm, stopThreads: stopThreads === true };
}

/** Stops the processes that the Agents section lists, and no others. */
export class ProcessControl {
  readonly #sessions: () => Promise<CodingAgentSession[]>;
  readonly #system: ProcessSystem;
  readonly #waitMs: number;
  /** Processes that still ran after a request to stop, and since when. */
  readonly #survivors = new Map<string, number>();

  constructor(
    /** Takes a new reading of the listed processes. */
    sessions: () => Promise<CodingAgentSession[]>,
    system: ProcessSystem = { processes: readProcesses, kill: (pid, signal) => process.kill(pid, signal) },
    waitMs = 3000,
  ) {
    this.#sessions = sessions;
    this.#system = system;
    this.#waitMs = waitMs;
  }

  async stop({ id, force, stopThreads }: Omit<AgentStopRequest, "confirm">): Promise<ActionResponse> {
    const session = (await this.#sessions()).find((s) => s.id === id);
    if (!session?.pid) throw ended();
    if (session.provider === "t3" && !stopThreads) {
      throw new HttpError("Stopping T3 Code can stop its threads", "threads_confirmation_required", 400);
    }
    for (const [key, at] of this.#survivors)
      if (performance.now() - at > FORCE_MS) this.#survivors.delete(key);
    if (force && !this.#survivors.has(id)) {
      throw new HttpError("Ask the process to stop first", "stop_first", 409);
    }
    const { rows, same } = await this.#check(id);
    if (runsFleet(session.pid, rows)) {
      throw new HttpError("Fleet itself runs in this process", "protected_process", 403);
    }
    if (!same) throw ended();
    this.#survivors.delete(id);
    try {
      this.#system.kill(session.pid, force ? "SIGKILL" : "SIGTERM");
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "ESRCH") throw ended();
      if (code === "EPERM") {
        throw new HttpError("macOS does not let Fleet stop this process", "permission_denied", 403);
      }
      throw error;
    }
    const end = performance.now() + this.#waitMs;
    while (true) {
      if (!(await this.#check(id)).same) return { ok: true, running: false };
      if (performance.now() >= end) break;
      await delay(300);
    }
    this.#survivors.set(id, performance.now());
    return { ok: true, running: true };
  }

  /** Whether the listed process still runs: same number, same start, same command. */
  async #check(id: string) {
    const { at, rows } = await this.#system.processes();
    return { rows, same: rows.some((row) => !row.state.startsWith("Z") && isProcess(id, row, at)) };
  }
}

const ended = () => new HttpError("That process has already ended", "process_missing", 404);
