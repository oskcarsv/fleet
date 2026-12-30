import { homedir } from "node:os";
import type { CodingAgentSession } from "../../../shared/types.ts";
import { run, workingDirectories } from "../../lib/exec.ts";
import { shareWhilePending } from "../../lib/share.ts";
import { openableFolder } from "../../security/host-folder.ts";
import { assess, type History } from "./health.ts";
import { conversationId, redactCommand } from "./identify.ts";
import { groupAgents, parseProcesses } from "./processes.ts";

export class AgentMonitor {
  #history = new Map<string, History>();
  #sessions: CodingAgentSession[] = [];

  get sessions(): CodingAgentSession[] {
    return this.#sessions;
  }

  readonly sample = shareWhilePending(() => this.#sample());

  async #sample(): Promise<CodingAgentSession[]> {
    const { stdout } = await run("/usr/bin/env", [
      "LC_ALL=C",
      "ps",
      "-Awwxo",
      "pid=,ppid=,state=,pcpu=,rss=,etime=,time=,command=",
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
        const result = await run("git", ["-C", directory, "branch", "--show-current"], {
          timeoutMs: 3000,
        }).catch(() => null);
        if (result?.code === 0 && result.stdout.trim()) branches.set(directory, result.stdout.trim());
      }),
    );
    const now = Date.now();
    const history = new Map<string, History>();
    this.#sessions = groups.map((group) => {
      const { root, agent, tree } = group;
      // The start time tells a reused PID apart from the original process.
      const known = [...this.#history].find(
        ([id]) =>
          id.startsWith(`${root.pid}-`) &&
          Math.abs(Number(id.split("-")[1]) - (now / 1000 - root.elapsed)) < 5,
      );
      const id = known?.[0] ?? `${root.pid}-${Math.round(now / 1000 - root.elapsed)}`;
      const { cpuPercent, health, next } = assess(group, known?.[1], now);
      history.set(id, next);
      const directory = directories.get(root.pid);
      const conversation = conversationId(root.command);
      const inProject = directory && directory !== "/" && directory !== homedir();
      return {
        id,
        name: agent.name,
        provider: agent.provider,
        ...(agent.bundleId && { bundleId: agent.bundleId }),
        pid: root.pid,
        ...(inProject && { project: directory.replace(homedir(), "~") }),
        ...(directory && folders.has(directory) && { folder: folders.get(directory)! }),
        ...(directory && branches.has(directory) && { branch: branches.get(directory)! }),
        cpuPercent,
        memMb: Math.round(tree.reduce((sum, row) => sum + row.rssKb, 0) / 1024),
        uptimeSeconds: Math.round(root.elapsed),
        health,
        command: redactCommand(root.command),
        ...(conversation && { conversation }),
      };
    });
    this.#history = history;
    return this.#sessions;
  }
}
