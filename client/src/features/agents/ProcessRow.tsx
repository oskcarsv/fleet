import { useState } from "react";
import { CircleStop, Code } from "lucide-react";
import type { AgentHealth, CodingAgentSession, DeviceId, T3Thread } from "../../../../shared/types";
import { describeProcess } from "../../lib/agents";
import { duration } from "../../lib/format";
import { ProviderIcon } from "./ProviderIcon";
import { TerminalLink } from "./TerminalLink";

const healthNames: Record<AgentHealth, string> = {
  stalled: "Possibly stalled",
  active: "Active",
  idle: "Idle",
};

interface Props {
  agent: CodingAgentSession;
  host: DeviceId;
  /** The T3 Code thread that runs in it, when that is certain. */
  thread?: T3Thread;
  /** Asks before it does anything. */
  stop: () => void;
}

export const processElement = (id: string) => "process-" + id;

export function ProcessRow({ agent, host, thread, stop }: Props) {
  const [shown, setShown] = useState(false);
  return (
    <div className="compact-row work-row" id={processElement(agent.id)} tabIndex={-1}>
      <ProviderIcon provider={agent.provider} bundleId={agent.bundleId} />
      <div className="grow">
        <strong>{agent.name}</strong>
        <small>{describeProcess(agent.name)}</small>
        {thread && (
          <small>
            Thread:{" "}
            {thread.url ? (
              <a target="_blank" rel="noopener noreferrer" href={thread.url}>
                {thread.title} ↗
              </a>
            ) : (
              thread.title
            )}
          </small>
        )}
        {agent.project && (
          <small className="ellipsis">{[agent.project, agent.branch].filter(Boolean).join(" · ")}</small>
        )}
        <small>
          {agent.health !== "idle" && (
            <span className={"state " + agent.health}>{healthNames[agent.health]} · </span>
          )}
          CPU {agent.cpuPercent}% · {agent.memMb} MB · Up {duration(agent.uptimeSeconds)}
        </small>
      </div>
      {agent.folder && <TerminalLink host={host} folder={agent.folder} />}
      <button
        aria-label={"Command of " + agent.name}
        title="Command"
        aria-expanded={shown}
        onClick={() => setShown(!shown)}
      >
        <Code />
      </button>
      <button aria-label={"Stop " + agent.name} title="Stop" onClick={stop}>
        <CircleStop />
      </button>
      {shown && <pre>{agent.command}</pre>}
    </div>
  );
}
