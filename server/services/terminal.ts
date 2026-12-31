import { spawn, type ChildProcess } from "node:child_process";
import { homedir } from "node:os";
import type { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { WebSocket } from "ws";
import type { FleetDevice, TerminalClientMessage, TerminalServerMessage } from "../../shared/types.ts";
import { HttpError } from "../lib/errors.ts";
import { hasPipes, shellQuote, until } from "../lib/exec.ts";
import { REMOTE_PATH, sshArgs } from "../lib/ssh.ts";

const BRIDGE = fileURLToPath(new URL("../pty_bridge.py", import.meta.url));
const SESSION_NAME = /^[A-Za-z0-9_-]{1,64}$/;
/** Output waiting for the browser before the shell has to wait. */
const HIGH_WATER = 1024 * 1024;
/** Input waiting for a program that does not read it. */
const MAX_PENDING_INPUT = 8 * 1024 * 1024;
/** The bridge gives the shell two seconds to hang up. */
const HANG_UP_MS = 5000;
/** Far more than anyone needs. Stops a page that keeps opening terminals. */
const MAX_TERMINALS = 32;

const bridges = new Set<ChildProcess>();

/** Waits until the shells of closed terminals have hung up. */
export async function endTerminals(graceMs: number): Promise<void> {
  await until(() => bridges.size === 0, graceMs);
  for (const bridge of bridges) bridge.kill(); // It goes on to hang up by itself.
}

export interface TerminalOptions {
  /** tmux session to attach to. */
  session: string | null;
  /** The session has to be a new one. Attaching to somebody's work by accident would be worse than an error. */
  create: boolean;
  /** Start folder, already checked by the path jail. */
  folder: string | null;
  cols: number;
  rows: number;
}

export function parseSessionName(raw: string | null): string | null {
  if (!raw) return null;
  if (!SESSION_NAME.test(raw)) {
    throw new HttpError("Invalid tmux session name", "invalid_session", 400);
  }
  return raw;
}

export function clampSize(raw: unknown, fallback: number): number {
  // Converting any other type could run into a value without a usable toString.
  const value = typeof raw === "number" || typeof raw === "string" ? Math.floor(Number(raw)) : NaN;
  return value >= 1 ? Math.min(value, 1000) : fallback;
}

function terminalCommand(
  device: FleetDevice,
  { session, create }: Pick<TerminalOptions, "session" | "create">,
): string[] {
  // -A attaches when the session exists and creates it otherwise.
  const tmux = session && ["tmux", "new-session", ...(create ? [] : ["-A"]), "-s", session];
  if (device.isHost) return tmux || [process.env.SHELL || "/bin/zsh", "-l"];
  const remote = tmux ? [REMOTE_PATH + tmux.map(shellQuote).join(" ")] : [];
  return ["ssh", ...sshArgs(device, true), ...remote];
}

function parseMessage(text: string): TerminalClientMessage | null {
  try {
    return JSON.parse(text) as TerminalClientMessage | null;
  } catch {
    return null;
  }
}

/** Writes sizes to the bridge. While it is busy only the newest one is kept. */
function sizeWriter(control: Writable): (cols: number, rows: number) => void {
  let next: string | null = null;
  control.on("error", () => {});
  control.on("drain", () => {
    if (next) control.write(next);
    next = null;
  });
  return (cols, rows) => {
    const line = `${cols} ${rows}\n`;
    if (control.writableNeedDrain) next = line;
    else control.write(line);
  };
}

export function openTerminal(ws: WebSocket, device: FleetDevice, options: TerminalOptions): void {
  if (bridges.size >= MAX_TERMINALS) {
    throw new HttpError("Too many terminals are open. Close some first.", "too_many", 429);
  }
  const env: NodeJS.ProcessEnv = { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" };
  // Fleet may itself be started inside tmux, which would refuse to nest.
  delete env.TMUX;
  // The folder is only ever a working directory, never part of a command.
  const cwd = options.folder ?? homedir();
  const child = spawn(
    "/usr/bin/python3",
    ["-I", BRIDGE, String(options.cols), String(options.rows), ...terminalCommand(device, options)],
    { cwd, env: { ...env, PWD: cwd }, stdio: ["pipe", "pipe", "pipe", "pipe"] },
  );
  const send = (message: TerminalServerMessage) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };
  child.on("error", (error) => {
    send({ type: "error", message: `Could not start the terminal: ${error.message}` });
    ws.close();
  });
  if (!hasPipes(child)) return; // The error follows.
  bridges.add(child);
  const stdin = child.stdin!;
  const stdout = child.stdout!;
  const resize = sizeWriter(child.stdio[3] as Writable);
  let hangUp: NodeJS.Timeout | undefined;

  stdin.on("error", () => {});
  child.stderr!.on("data", (chunk: Buffer) => console.error(`terminal: ${chunk.toString().trim()}`));
  stdout.on("data", (chunk: Buffer) => {
    ws.send(chunk, { binary: true }, () => {
      if (stdout.isPaused() && ws.bufferedAmount < HIGH_WATER / 2) stdout.resume();
    });
    if (ws.bufferedAmount > HIGH_WATER) stdout.pause();
  });
  child.on("close", (code) => {
    bridges.delete(child);
    clearTimeout(hangUp);
    send({ type: "exit", code });
    ws.close();
  });

  ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const message = parseMessage(data.toString());
    if (message?.type === "input" && typeof message.data === "string") {
      stdin.write(message.data);
      if (stdin.writableLength > MAX_PENDING_INPUT) ws.terminate();
    } else if (message?.type === "resize") {
      resize(clampSize(message.cols, options.cols), clampSize(message.rows, options.rows));
    }
  });
  ws.on("close", () => {
    // EOF makes the bridge hang up the shell; tmux sessions survive that.
    stdin.end();
    stdout.resume();
    // With a lot of input still waiting, the bridge would never get to the EOF.
    hangUp = setTimeout(() => child.kill(), HANG_UP_MS);
  });
}
