import { homedir } from "node:os";
import type { CodingAgentSession } from "../../../shared/types.ts";
import { run, workingDirectories } from "../../lib/exec.ts";
import { shareWhilePending } from "../../lib/share.ts";
import { openableFolder } from "../../security/host-folder.ts";
import { assess, type History } from "./health.ts";
import { conversationId, redactCommand } from "./identify.ts";
import { groupAgents, isProcess, processId, readProcesses } from "./processes.ts";

export class AgentMonitor {
  #history = new Map<string, History>();
  #sessions: CodingAgentSession[] = [];

  get sessions(): CodingAgentSession[] {
    return this.#sessions;
  }

  /** The agents with their folders and branches. */
  readonly sample = shareWhilePending(() => this.#sample());
  /** Only what is needed to notice a stall later. Costs a single ps. */
  readonly track = shareWhilePending(() => this.#track());

  async #track() {
    const { at, rows } = await readProcesses();
    const history = new Map<string, History>();
    const agents = groupAgents(rows).map((group) => {
      const known = [...this.#history].find(([id]) => isProcess(id, group.root, at));
      const id = known?.[0] ?? processId(group.root, at);
      const { cpuPercent, health, next } = assess(group, known?.[1], at * 1000);
      history.set(id, next);
      return { ...group, id, cpuPercent, health };
    });
    this.#history = history;
    return agents;
  }

  async #sample(): Promise<CodingAgentSession[]> {
    const agents = await this.track();
    const directories = await workingDirectories(agents.map(({ root }) => root.pid));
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
    this.#sessions = agents.map(({ root, agent, tree, id, cpuPercent, health }) => {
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
    return this.#sessions;
  }
}
