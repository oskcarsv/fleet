import { spawn } from "node:child_process";
import { homedir } from "node:os";
import type { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { WebSocket } from "ws";
import type {
  FleetDevice,
  TerminalClientMessage,
  TerminalServerMessage,
  TmuxSession,
} from "../shared/types.ts";
import { SecurityError } from "../shared/security.ts";
import { REMOTE_PATH, runOn, shellQuote, sshArgs } from "./exec.ts";

const BRIDGE = fileURLToPath(new URL("./pty_bridge.py", import.meta.url));
const SESSION_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const HIGH_WATER = 1024 * 1024;

export function parseTmuxSessions(output: string): TmuxSession[] {
  return output.split("\n").flatMap((line) => {
    // The name comes last because it may contain anything but a newline.
    const match = /^(\d+) (\d+) (\d+) (.+)$/.exec(line);
    if (!match) return [];
    return [{
      name: match[4]!,
      windows: Number(match[1]),
      attached: Number(match[2]) > 0,
      createdAt: new Date(Number(match[3]) * 1000).toISOString(),
    }];
  });
}

export async function listTmuxSessions(device: FleetDevice): Promise<TmuxSession[]> {
  const result = await runOn(
    device,
    "tmux list-sessions -F '#{session_windows} #{session_attached} #{session_created} #{session_name}'",
  );
  if (result.code === 127) {
    throw new SecurityError(`tmux is not installed on ${device.name}`, "tmux_missing", 404);
  }
  if (result.code !== 0 && !/no server running|error connecting/.test(result.stderr)) {
    throw new SecurityError(`tmux failed on ${device.name}`, "tmux_failed", 502);
  }
  return parseTmuxSessions(result.stdout);
}

export function parseSessionName(raw: string | null): string | null {
  if (!raw) return null;
  if (!SESSION_NAME.test(raw)) {
    throw new SecurityError("Invalid tmux session name", "invalid_session", 400);
  }
  return raw;
}

export function clampSize(raw: unknown, fallback: number): number {
  const value = Math.floor(Number(raw));
  return value >= 1 ? Math.min(value, 1000) : fallback;
}

function terminalCommand(device: FleetDevice, session: string | null): string[] {
  // -A attaches when the session exists and creates it otherwise.
  const tmux = session && ["tmux", "new-session", "-A", "-s", session];
  if (device.isHost) return tmux || [process.env.SHELL || "/bin/zsh", "-l"];
  const remote = tmux ? [REMOTE_PATH + tmux.map(shellQuote).join(" ")] : [];
  return ["ssh", ...sshArgs(device, true), ...remote];
}

export function openTerminal(
  ws: WebSocket,
  device: FleetDevice,
  options: { session: string | null; folder: string | null; cols: number; rows: number },
): void {
  const send = (message: TerminalServerMessage) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };
  const env = { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" };
  // Fleet may itself be started inside tmux, which would refuse to nest.
  delete (env as NodeJS.ProcessEnv).TMUX;
  // The folder is only ever a working directory, never part of a command.
  const cwd = options.folder ?? homedir();
  const child = spawn(
    "/usr/bin/python3",
    ["-I", BRIDGE, String(options.cols), String(options.rows), ...terminalCommand(device, options.session)],
    { cwd, env: { ...env, PWD: cwd }, stdio: ["pipe", "pipe", "pipe", "pipe"] },
  );
  const { stdin, stdout, stderr } = child;
  const control = child.stdio[3] as Writable;
  stdin!.on("error", () => {});
  control.on("error", () => {});
  stderr!.on("data", (chunk: Buffer) => console.error(`terminal: ${chunk.toString().trim()}`));

  stdout!.on("data", (chunk: Buffer) => {
    ws.send(chunk, { binary: true }, () => {
      if (stdout!.isPaused() && ws.bufferedAmount < HIGH_WATER / 2) stdout!.resume();
    });
    if (ws.bufferedAmount > HIGH_WATER) stdout!.pause();
  });
  child.on("error", (error) => {
    send({ type: "error", message: `Could not start the terminal: ${error.message}` });
    ws.close();
  });
  child.on("close", (code) => {
    send({ type: "exit", code });
    ws.close();
  });

  ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    let message: TerminalClientMessage;
    try {
      message = JSON.parse(data.toString()) as TerminalClientMessage;
    } catch {
      return;
    }
    if (message?.type === "input" && typeof message.data === "string") {
      stdin!.write(message.data);
    } else if (message?.type === "resize") {
      control.write(`${clampSize(message.cols, options.cols)} ${clampSize(message.rows, options.rows)}\n`);
    }
  });
  ws.on("close", () => {
    // EOF makes the bridge hang up the shell; tmux sessions survive that.
    stdin!.end();
    stdout!.resume();
  });
}
