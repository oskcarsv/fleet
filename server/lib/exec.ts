import { spawn } from "node:child_process";

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs a program without a shell. Resolves for any exit code. */
export function run(
  command: string,
  args: string[],
  options: { timeoutMs?: number; input?: string; maxBytes?: number } = {},
): Promise<RunResult> {
  const { timeoutMs = 10_000, input, maxBytes = 16 * 1024 * 1024 } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    let failure: Error | null = null;
    const stop = (message: string) => {
      failure ??= new Error(message);
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => stop(`${command} timed out`), timeoutMs);
    const collect = (into: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) stop(`${command} produced too much output`);
      else into.push(chunk);
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (failure) reject(failure);
      else {
        resolve({
          code,
          stdout: Buffer.concat(out).toString("utf8"),
          stderr: Buffer.concat(err).toString("utf8"),
        });
      }
    });
    child.stdin.on("error", () => {}); // The program may exit before reading.
    child.stdin.end(input);
  });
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
