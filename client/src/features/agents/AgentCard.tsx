import { GitBranch } from "lucide-react";
import type { AgentHealth, CodingAgentSession, DeviceId } from "../../../../shared/types";
import { duration } from "../../lib/format";
import { TerminalLink } from "./TerminalLink";

const marks: Record<CodingAgentSession["provider"], string> = {
  t3: "M3 6l9-4 9 4-9 4z M3 12l9 4 9-4 M3 18l9 4 9-4",
  codex: "M8 5L2 12l6 7 M16 5l6 7-6 7 M14 3l-4 18",
  claude: "M3 16L8 5l4 14 4-14 5 11 M3 12h18",
  antigravity: "M2 18L12 3l10 15-10-4z M8 20h8",
  other: "M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10",
};
export const healthNames: Record<AgentHealth, string> = {
  stalled: "Possibly Stalled",
  active: "Active",
  idle: "Idle",
};
const tones: Record<AgentHealth, string> = { active: "good", stalled: "warn", idle: "" };

export function AgentCard({ agent, host }: { agent: CodingAgentSession; host: DeviceId }) {
  return (
    <article className="panel">
      <header>
        <h2>
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          >
            <path d={marks[agent.provider]} />
          </svg>{" "}
          {agent.name}
        </h2>
        <span className={"badge " + tones[agent.health]}>{healthNames[agent.health]}</span>
      </header>
      {agent.project && <small className="ellipsis">{agent.project}</small>}
      {agent.branch && (
        <p className="ellipsis">
          <GitBranch /> {agent.branch}
        </p>
      )}
      <small>
        CPU {agent.cpuPercent}% · {agent.memMb} MB · Up {duration(agent.uptimeSeconds)}
      </small>
      {agent.folder && <TerminalLink host={host} folder={agent.folder} />}
      <details>
        <summary>Command</summary>
        <pre>{agent.command}</pre>
      </details>
    </article>
  );
}
