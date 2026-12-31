import { setTimeout as delay } from "node:timers/promises";
import type { ActionResponse, AppRequest, HostApp } from "../../shared/types.ts";
import { readProcesses, runsFleet } from "../collectors/agents/processes.ts";
import { HttpError } from "../lib/errors.ts";
import { run } from "../lib/exec.ts";
import { APPS, InstalledApps, T3_CODE } from "./installed-apps.ts";

/**
 * Asks the app to quit, as its own menu does, so it can still offer to save.
 * Unlike an Apple event, this neither starts the app nor waits for an answer.
 * Only the given processes are asked, and only if they are this very app:
 * another copy of it may be open, or a number may have a new owner.
 */
const QUIT = `
  ObjC.import("AppKit");
  function run([id, path, ...pids]) {
    let asked = 0;
    for (const pid of pids) {
      const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(pid));
      if (app.isNil() || app.bundleIdentifier.js !== id || app.bundleURL.path.js !== path) continue;
      if (app.terminate) asked++;
    }
    return asked;
  }`;

/** What this service needs from the Mac. Tests replace it. */
export interface AppSystem {
  installed: Pick<InstalledApps, "path">;
  processes: typeof readProcesses;
  run: typeof run;
}

export function parseAppRequest(body: unknown): AppRequest {
  const { bundleId, action, confirm, stopThreads } = (body ?? {}) as Partial<
    Record<keyof AppRequest, unknown>
  >;
  if (confirm !== true) {
    throw new HttpError("Opening and quitting apps must be confirmed", "confirmation_required", 400);
  }
  if (typeof bundleId !== "string" || !APPS.has(bundleId)) {
    throw new HttpError("Unknown app", "unknown_app", 404);
  }
  if (action !== "open" && action !== "quit") {
    throw new HttpError("Unknown app action", "invalid_action", 400);
  }
  if (action === "quit" && bundleId === T3_CODE && stopThreads !== true) {
    throw new HttpError("Quitting T3 Code can stop its threads", "threads_confirmation_required", 400);
  }
  return { bundleId, action, confirm };
}

/** Opens and quits the known apps on this Mac. */
export class AppControl {
  readonly #system: AppSystem;
  readonly #waitMs: number;

  constructor(
    system: AppSystem = { installed: new InstalledApps(), processes: readProcesses, run },
    waitMs = 3000,
  ) {
    this.#system = system;
    this.#waitMs = waitMs;
  }

  async list(): Promise<HostApp[]> {
    const { rows } = await this.#system.processes();
    const apps = await Promise.all(
      [...APPS].map(async ([bundleId, { name, provider }]) => {
        const path = await this.#system.installed.path(bundleId);
        return path ? [{ bundleId, name, provider, running: rows.some(isMain(path)) }] : [];
      }),
    );
    return apps.flat();
  }

  async act({ bundleId, action }: Pick<AppRequest, "bundleId" | "action">): Promise<ActionResponse> {
    const path = await this.#system.installed.path(bundleId);
    if (!path) throw new HttpError("This app is not installed here", "app_missing", 404);
    const { rows } = await this.#system.processes();
    const running = rows.filter(isMain(path));
    if ((action === "open") === running.length > 0) return { ok: true, running: action === "open" };
    if (running.some(({ pid }) => runsFleet(pid, rows))) {
      throw new HttpError("Fleet itself runs in this app", "protected_process", 403);
    }
    const [command, ...args] =
      action === "open"
        ? ["/usr/bin/open", path]
        : [
            ...["/usr/bin/osascript", "-l", "JavaScript", "-e", QUIT, bundleId, path],
            ...running.map(({ pid }) => String(pid)),
          ];
    const result = await this.#system.run(command!, args);
    if (result.code !== 0 || (action === "quit" && Number(result.stdout) === 0)) {
      console.error(`apps: ${action} of ${bundleId} failed with code ${result.code}`);
      throw new HttpError(`macOS could not ${action} this app`, "app_failed", 502);
    }
    return { ok: true, running: await this.#settle(path, action === "open") };
  }

  /** Waits a little for the app to start or quit, and says whether it runs. */
  async #settle(path: string, expected: boolean): Promise<boolean> {
    const end = performance.now() + this.#waitMs;
    while (true) {
      const running = (await this.#system.processes()).rows.some(isMain(path));
      if (running === expected || performance.now() >= end) return running;
      await delay(300);
    }
  }
}

/** Matches the main process of the app at this path. */
const isMain =
  (path: string) =>
  ({ command }: { command: string }) =>
    command.startsWith(`${path}/Contents/MacOS/`);
