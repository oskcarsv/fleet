import type { FleetDevice, TmuxSession } from "../../shared/types.ts";
import { HttpError } from "../lib/errors.ts";
import { runOn } from "../lib/ssh.ts";

export function parseTmuxSessions(output: string): TmuxSession[] {
  return output.split("\n").flatMap((line) => {
    // The name comes last because it may contain anything but a newline.
    const match = /^(\d+) (\d+) (\d+) (.+)$/.exec(line);
    const created = new Date(Number(match?.[3]) * 1000);
    if (!match || Number.isNaN(created.getTime())) return [];
    return [
      {
        name: match[4]!,
        windows: Number(match[1]),
        attached: Number(match[2]) > 0,
        createdAt: created.toISOString(),
      },
    ];
  });
}

export async function listTmuxSessions(device: FleetDevice): Promise<TmuxSession[]> {
  const result = await runOn(
    device,
    "tmux list-sessions -F '#{session_windows} #{session_attached} #{session_created} #{session_name}'",
  );
  if (result.code === 127) {
    throw new HttpError(`tmux is not installed on ${device.name}`, "tmux_missing", 404);
  }
  if (result.code !== 0 && !/no server running|error connecting/.test(result.stderr)) {
    throw new HttpError(`tmux failed on ${device.name}`, "tmux_failed", 502);
  }
  return parseTmuxSessions(result.stdout);
}
