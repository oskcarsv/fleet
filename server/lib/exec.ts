import { spawn, type ChildProcess } from "node:child_process";

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

const running = new Set<ChildProcess>();

/**
 * Runs a program without a shell. Resolves for any exit code. Past the time
 * limit it fails at once, and whatever the program has started ends with it.
 */
export function run(
  command: string,
  args: string[],
  options: { timeoutMs?: number; input?: string; maxBytes?: number } = {},
): Promise<RunResult> {
  const { timeoutMs = 10_000, input, maxBytes = 16 * 1024 * 1024 } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], detached: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    const stop = (message: string) => {
      clearTimeout(timer);
      reject(new Error(message));
      endGroup(child);
      // A process that got away must not keep the pipes open.
      for (const stream of child.stdio) stream?.destroy();
    };
    running.add(child);
    const timer = setTimeout(() => stop(`${command} timed out`), timeoutMs);
    child.on("error", (error) => {
      running.delete(child);
      clearTimeout(timer);
      reject(error);
    });
    if (!hasPipes(child)) return; // The error follows.
    const collect = (into: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) stop(`${command} produced too much output`);
      else into.push(chunk);
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    child.on("close", (code) => {
      running.delete(child);
      clearTimeout(timer);
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
    child.stdin.on("error", () => {}); // The program may exit before reading.
    child.stdin.end(input);
  });
}

/**
 * Without free file descriptors, spawn() returns a child that has no pipes, and
 * reports the error later. Unless someone listens for it by then, Fleet ends.
 */
export const hasPipes = (child: ChildProcess): boolean => child.stdout !== undefined;

/** Ends a child that was started as the leader of its own group, with everything in the group. */
function endGroup(child: ChildProcess): void {
  try {
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL"); // The group is already gone.
  }
}

/** Lets programs that are still running finish, such as a change that was just asked for, and then ends them. */
export async function endPrograms(graceMs: number): Promise<void> {
  await until(() => running.size === 0, graceMs);
  for (const child of running) endGroup(child);
}

/** Waits for something, but not longer than this. */
export async function until(done: () => boolean, limitMs: number): Promise<void> {
  const end = performance.now() + limitMs;
  while (!done() && performance.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
}

/** Working directory of each process that this user may inspect. */
export async function workingDirectories(pids: number[]): Promise<Map<number, string>> {
  const found = new Map<number, string>();
  if (pids.length === 0) return found;
  // lsof exits with 1 if any process is already gone; the rest is still valid.
  const result = await run("/usr/sbin/lsof", ["-a", "-d", "cwd", "-p", pids.join(","), "-Fn"]).catch(
    () => null,
  );
  let pid = 0;
  for (const line of result?.stdout.split("\n") ?? []) {
    if (line[0] === "p") pid = Number(line.slice(1));
    else if (line[0] === "n") found.set(pid, line.slice(1));
  }
  return found;
}

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
