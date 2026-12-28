import { identifyAgent, type AgentKind } from "./identify.ts";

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

/** ps durations: [[dd-]hh:]mm:ss[.cc] */
export function parseDuration(text: string): number {
  const [days, clock] = text.includes("-") ? text.split("-") : ["0", text];
  return clock!.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) + Number(days) * 86400;
}

export function parseProcesses(output: string): ProcessRow[] {
  return output.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(line);
    if (!m) return [];
    return [
      {
        pid: Number(m[1]),
        ppid: Number(m[2]),
        state: m[3]!,
        cpuPercent: Number(m[4]),
        rssKb: Number(m[5]),
        elapsed: parseDuration(m[6]!),
        cpuSeconds: parseDuration(m[7]!),
        command: m[8]!,
      },
    ];
  });
}

export interface AgentProcess {
  root: ProcessRow;
  agent: AgentKind;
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
