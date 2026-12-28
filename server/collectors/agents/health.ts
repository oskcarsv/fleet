import type { AgentHealth } from "../../../shared/types.ts";
import type { AgentProcess } from "./processes.ts";

// Waiting for a model's reply uses very little CPU.
const ACTIVE_CPU_PERCENT = 0.5;
const ACTIVE_GRACE_MS = 45_000;
const STALLED_AFTER_MS = 10 * 60_000;

/** What the previous sample of an agent looked like. */
export interface History {
  cpuByPid: Map<number, number>;
  sampledAt: number;
  firstSeenAt: number;
  lastActiveAt: number | null;
}

/**
 * Active: it used CPU or started a process recently. Stalled: suspended, or a tool command it
 * started is still running although nothing has used CPU for ten minutes.
 * Idle: quiet with no tool running, usually waiting for a prompt.
 */
export function assess(
  { root, agent, tree }: AgentProcess,
  previous: History | undefined,
  now: number,
): { cpuPercent: number; health: AgentHealth; next: History } {
  let cpuPercent = tree.reduce((sum, row) => sum + row.cpuPercent, 0);
  if (previous && now > previous.sampledAt) {
    // Compared per process, so that an exiting child does not hide activity.
    const used = tree.reduce(
      (sum, row) => sum + Math.max(0, row.cpuSeconds - (previous.cpuByPid.get(row.pid) ?? 0)),
      0,
    );
    cpuPercent = (used / (now - previous.sampledAt)) * 100_000;
  }
  const startedChild = previous !== undefined && tree.some((row) => !previous.cpuByPid.has(row.pid));
  const lastActiveAt =
    startedChild || cpuPercent >= ACTIVE_CPU_PERCENT ? now : (previous?.lastActiveAt ?? null);
  const firstSeenAt = previous?.firstSeenAt ?? now;
  // Counted from the first sample at the earliest: a stall has to be observed.
  const quietMs = now - (lastActiveAt ?? firstSeenAt);
  const runningTool =
    !agent.app &&
    tree.some((row) => /^(\S*\/)?(ba|z|da)?sh\s+-\w*c\s/.test(row.command) && root.elapsed - row.elapsed > 5);
  let health: AgentHealth = "idle";
  if (/^[TZ]/.test(root.state)) health = "stalled";
  else if (lastActiveAt !== null && quietMs < ACTIVE_GRACE_MS) health = "active";
  else if (runningTool && quietMs >= STALLED_AFTER_MS) health = "stalled";
  return {
    cpuPercent: Math.round(cpuPercent * 10) / 10,
    health,
    next: {
      cpuByPid: new Map(tree.map((row) => [row.pid, row.cpuSeconds])),
      sampledAt: now,
      firstSeenAt,
      lastActiveAt,
    },
  };
}
