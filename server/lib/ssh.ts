import type { FleetDevice } from "../../shared/types.ts";
import { config } from "./config.ts";
import { HttpError } from "./errors.ts";
import { run, shellQuote, type RunResult } from "./exec.ts";

/** Homebrew tools are missing from the PATH of non-login SSH shells. */
export const REMOTE_PATH =
  "PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin; export PATH; ";

export function sshArgs(device: FleetDevice, interactive = false): string[] {
  if (!device.online || !device.tailscaleIp) {
    throw new HttpError(`${device.name} is offline`, "device_offline", 503);
  }
  return [
    ...(interactive ? ["-tt"] : ["-T", "-o", "BatchMode=yes"]),
    "-o",
    "ConnectTimeout=6",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=3",
    "-o",
    "StrictHostKeyChecking=accept-new",
    // A shared connection would outlive the command that opened it, or end with it for all others.
    "-o",
    "ControlMaster=no",
    "-o",
    "ControlPath=none",
    "-o",
    "ForwardAgent=no",
    "-o",
    "ClearAllForwardings=yes",
    "-l",
    config.airSshUser,
    "--",
    device.tailscaleIp,
  ];
}

/** Arguments that run a POSIX sh script on the other Mac, whatever its login shell is. */
export function sshShellArgs(device: FleetDevice, script: string): string[] {
  return [...sshArgs(device), `/bin/sh -c ${shellQuote(REMOTE_PATH + script)}`];
}

/** Runs a POSIX sh script on the host or, over SSH, on the other Mac. */
export async function runOn(
  device: FleetDevice,
  script: string,
  timeoutMs = 15_000,
  input?: string,
): Promise<RunResult> {
  if (device.isHost) return run("/bin/sh", ["-c", script], { timeoutMs, input });
  const result = await run("ssh", sshShellArgs(device, script), { timeoutMs, input });
  if (result.code === 255) throw sshError(device, result.stderr);
  return result;
}

export function sshError(device: FleetDevice, stderr: string): HttpError {
  if (/permission denied|host key verification/i.test(stderr)) {
    return new HttpError(
      `SSH to ${device.name} was refused. Set up key login for this Mac first.`,
      "ssh_auth_failed",
      502,
    );
  }
  return new HttpError(
    `${device.name} did not accept an SSH connection. Check that Remote Login is on.`,
    "ssh_unreachable",
    502,
  );
}
