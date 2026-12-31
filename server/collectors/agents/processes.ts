import { createHmac, randomBytes } from "node:crypto";
import { HttpError } from "../../lib/errors.ts";
import { run, type RunResult } from "../../lib/exec.ts";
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

/** Every process on this Mac, and when they were read, in seconds. */
export async function readProcesses(): Promise<{ at: number; rows: ProcessRow[] }> {
  const at = Date.now() / 1000;
  const result = await run("/usr/bin/env", [
    "LC_ALL=C",
    "ps",
    "-Awwxo",
    "pid=,ppid=,state=,pcpu=,rss=,etime=,time=,command=",
  ]);
  return { at, rows: completeProcesses(result) };
}

/** A failed or partial list must not look as if processes had ended, so Fleet itself has to be in it. */
export function completeProcesses({ code, stdout }: Pick<RunResult, "code" | "stdout">): ProcessRow[] {
  const rows = parseProcesses(stdout);
  if (code !== 0 || !rows.some((row) => row.pid === process.pid)) {
    throw new HttpError("The processes of this Mac could not be read", "processes_unreadable", 503);
  }
  return rows;
}

const key = randomBytes(32);
/** Tells command lines apart without giving away what they contain. */
const fingerprint = (command: string) => createHmac("sha256", key).update(command).digest("hex").slice(0, 16);

/** Identifies a process by number, start and full command, so that nothing else can take its place. */
export const processId = (row: ProcessRow, at: number) =>
  `${row.pid}-${Math.round(at - row.elapsed)}-${fingerprint(row.command)}`;

/** Whether the ID stands for this process. ps gives start times in whole seconds only. */
export function isProcess(id: string, row: ProcessRow, at: number): boolean {
  const [pid, start, command] = id.split("-");
  return (
    Number(pid) === row.pid &&
    Math.abs(Number(start) - (at - row.elapsed)) < 5 &&
    command === fingerprint(row.command)
  );
}

/** Whether the process is this one, or one that it runs in. */
export function runsFleet(pid: number, rows: ProcessRow[]): boolean {
  const parents = new Map(rows.map((row) => [row.pid, row.ppid]));
  let current: number | undefined = process.pid;
  for (let depth = 0; current && depth < 100; depth++) {
    if (current === pid) return true;
    current = parents.get(current);
  }
  return false;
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
