import { homedir } from "node:os";
import { basename } from "node:path";
import type { AgentHealth, CodingAgentSession } from "../shared/types.ts";
import { run, workingDirectories } from "./exec.ts";
import { openableFolder } from "./files.ts";

type Provider = CodingAgentSession["provider"];

export interface ProcessRow {
  pid: number;
  ppid: number;
  state: string;
  cpuPercent: number;
  rssKb: number;
  elapsed: number;
  cpuSeconds: number;
  command: string;
}

// Waiting for a model's reply uses very little CPU.
const ACTIVE_CPU_PERCENT = 0.5;
const ACTIVE_GRACE_MS = 45_000;
const STALLED_AFTER_MS = 10 * 60_000;

/** ps durations: [[dd-]hh:]mm:ss[.cc] */
export function parseDuration(text: string): number {
  const [days, clock] = text.includes("-") ? text.split("-") : ["0", text];
  return clock!.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) + Number(days) * 86400;
}

export function parseProcesses(output: string): ProcessRow[] {
  return output.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(line);
    if (!m) return [];
    return [{
      pid: Number(m[1]),
      ppid: Number(m[2]),
      state: m[3]!,
      cpuPercent: Number(m[4]),
      rssKb: Number(m[5]),
      elapsed: parseDuration(m[6]!),
      cpuSeconds: parseDuration(m[7]!),
      command: m[8]!,
    }];
  });
}

export function identifyAgent(command: string): { provider: Provider; name: string; app: boolean } | null {
  // App bundle paths contain spaces, so match them before splitting arguments.
  const app = /^\/.*?\/(T3 Code[^/]*|Claude|Codex|Antigravity)\.app\/Contents\/MacOS\/[^/]+$/.exec(
    command.replace(/ --?\w.*$/, ""),
  )?.[1];
  if (app) {
    const provider = app.startsWith("T3") ? "t3" : (app.toLowerCase() as Provider);
    return { provider, name: `${app} app`, app: true };
  }
  const words = command.split(/\s+/);
  let program = basename(words[0] ?? "");
  if (/^(node|bun|deno)$/.test(program)) {
    const script = words.slice(1).find((word) => !word.startsWith("-")) ?? "";
    program = /@anthropic-ai\/claude-code/.test(script) ? "claude" : basename(script).replace(/\.[cm]?js$/, "");
  }
  switch (program) {
    case "t3": return { provider: "t3", name: "T3 Code server", app: true };
    case "claude": return { provider: "claude", name: "Claude Code", app: false };
    case "codex": return { provider: "codex", name: "Codex", app: false };
    case "agy":
    case "antigravity": return { provider: "antigravity", name: "Antigravity", app: false };
    case "gemini": return { provider: "other", name: "Gemini CLI", app: false };
    case "cursor-agent": return { provider: "other", name: "Cursor Agent", app: false };
    case "opencode": return { provider: "other", name: "OpenCode", app: false };
    case "aider": return { provider: "other", name: "Aider", app: false };
    default: return null;
  }
}

/** Command lines can carry credentials, which must not reach the browser. */
export function redactCommand(command: string): string {
  return command
    .replace(/((?:^|\s)-{1,2}[\w-]*(?:token|secret|password|passwd|api-?key|auth|credential)[\w-]*[= ])("[^"]*"|'[^']*'|\S+)/gi, "$1[redacted]")
    .replace(/(\b\w*(?:token|secret|password|passwd|api_?key)\w*["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,}]+)/gi, "$1[redacted]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|pk|ghp|gho|github_pat|xox[a-z]|tskey)[-_][\w-]{8,}/g, "[redacted]")
    .replace(/(\w+:\/\/[^\s:/@]+:)[^\s@]+@/g, "$1[redacted]@")
    .slice(0, 300);
}

interface History {
  cpuByPid: Map<number, number>;
  sampledAt: number;
  firstSeenAt: number;
  lastActiveAt: number | null;
}

export interface AgentProcess {
  root: ProcessRow;
  agent: { provider: Provider; name: string; app: boolean };
  /** The root and its descendants, minus any nested agent's own processes. */
  tree: ProcessRow[];
}

export function groupAgents(rows: ProcessRow[]): AgentProcess[] {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const identified = new Map(rows.map((row) => [row.pid, identifyAgent(row.command)]));
  const owners = new Map<number, number | null>();
  const ownerOf = (row: ProcessRow, depth = 0): number | null => {
    const known = owners.get(row.pid);
    if (known !== undefined) return known;
    const parent = byPid.get(row.ppid);
    const inherited = parent && parent !== row && depth < 100 ? ownerOf(parent, depth + 1) : null;
    const agent = identified.get(row.pid);
    const nested = inherited !== null && identified.get(inherited)?.provider === agent?.provider;
    const owner = agent && !nested ? row.pid : inherited;
    owners.set(row.pid, owner);
    return owner;
  };
  const groups = new Map<number, AgentProcess>();
  for (const row of rows) {
    const owner = ownerOf(row);
    if (owner === null) continue;
    let group = groups.get(owner);
    if (!group) {
      group = { root: byPid.get(owner)!, agent: identified.get(owner)!, tree: [] };
      groups.set(owner, group);
    }
    group.tree.push(row);
  }
  return [...groups.values()];
}

export class AgentMonitor {
  #history = new Map<string, History>();
  #sessions: CodingAgentSession[] = [];
  #pending: Promise<CodingAgentSession[]> | null = null;

  get sessions(): CodingAgentSession[] {
    return this.#sessions;
  }

  sample(): Promise<CodingAgentSession[]> {
    this.#pending ??= this.#sample().finally(() => {
      this.#pending = null;
    });
    return this.#pending;
  }

  async #sample(): Promise<CodingAgentSession[]> {
    const { stdout } = await run("/usr/bin/env", [
      "LC_ALL=C", "ps", "-Awwxo", "pid=,ppid=,state=,pcpu=,rss=,etime=,time=,command=",
    ]);
    const groups = groupAgents(parseProcesses(stdout));
    const directories = await workingDirectories(groups.map((group) => group.root.pid));
    const branches = new Map<string, string>();
    const folders = new Map<string, string>();
    await Promise.all(
      [...new Set(directories.values())].map(async (directory) => {
        if (directory === "/" || directory === homedir()) return;
        const folder = await openableFolder(directory);
        if (folder) folders.set(directory, folder);
        const result = await run("git", ["-C", directory, "branch", "--show-current"], { timeoutMs: 3000 })
          .catch(() => null);
        if (result?.code === 0 && result.stdout.trim()) branches.set(directory, result.stdout.trim());
      }),
    );
    const now = Date.now();
    const history = new Map<string, History>();
    this.#sessions = groups.map((group) => {
      const { root, agent, tree } = group;
      // The start time tells a reused PID apart from the original process.
      const known = [...this.#history].find(
        ([id]) => id.startsWith(`${root.pid}-`) && Math.abs(Number(id.split("-")[1]) - (now / 1000 - root.elapsed)) < 5,
      );
      const id = known?.[0] ?? `${root.pid}-${Math.round(now / 1000 - root.elapsed)}`;
      const { cpuPercent, health, next } = assess(group, known?.[1], now);
      history.set(id, next);
      const directory = directories.get(root.pid);
      const inProject = directory && directory !== "/" && directory !== homedir();
      return {
        id,
        name: agent.name,
        provider: agent.provider,
        pid: root.pid,
        ...(inProject && { project: directory.replace(homedir(), "~") }),
        ...(directory && folders.has(directory) && { folder: folders.get(directory)! }),
        ...(directory && branches.has(directory) && { branch: branches.get(directory)! }),
        cpuPercent,
        memMb: Math.round(tree.reduce((sum, row) => sum + row.rssKb, 0) / 1024),
        uptimeSeconds: Math.round(root.elapsed),
        health,
        command: redactCommand(root.command),
      };
    });
    this.#history = history;
    return this.#sessions;
  }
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
  const lastActiveAt = startedChild || cpuPercent >= ACTIVE_CPU_PERCENT ? now : (previous?.lastActiveAt ?? null);
  const firstSeenAt = previous?.firstSeenAt ?? now;
  // Counted from the first sample at the earliest: a stall has to be observed.
  const quietMs = now - (lastActiveAt ?? firstSeenAt);
  const runningTool = !agent.app && tree.some(
    (row) => /^(\S*\/)?(ba|z|da)?sh\s+-\w*c\s/.test(row.command) && root.elapsed - row.elapsed > 5,
  );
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
