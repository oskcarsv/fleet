import { useState } from "react";
import type { AgentProvider, CodingAgentSession, DeviceId, T3Thread } from "../../../../shared/types";
import { Loading } from "../../components/Loading";
import { Menu } from "../../components/Menu";
import { providerNames } from "../../lib/agents";
import { ProcessRow } from "./ProcessRow";
import { StopDialog } from "./StopDialog";

interface Props {
  agents?: CodingAgentSession[];
  host: DeviceId;
  /** Threads by the id of the process that runs them. */
  threads: Map<string, T3Thread>;
  /** Shows only these, or all when empty. */
  provider: AgentProvider | "";
  setProvider: (provider: AgentProvider | "") => void;
}

export function Processes({ agents, host, threads, provider, setProvider }: Props) {
  // Kept here, because a row moves when its process becomes idle.
  const [stopping, setStopping] = useState<CodingAgentSession>();
  if (!agents) return <Loading />;
  const providers = [...new Set(agents.map((a) => a.provider))];
  // Its last process may have ended.
  const chosen = provider && providers.includes(provider) ? provider : "";
  const list = agents
    .filter((a) => !chosen || a.provider === chosen)
    .sort((a, b) => Number(b.health === "stalled") - Number(a.health === "stalled"));
  const groups = {
    Running: list.filter((a) => a.health !== "idle"),
    Idle: list.filter((a) => a.health === "idle"),
  };
  return (
    <>
      <header>
        <h2>Processes</h2>
        {providers.length > 1 && (
          <Menu
            label="Provider"
            items={{ "": "All", ...Object.fromEntries(providers.map((p) => [p, providerNames[p]])) }}
            value={chosen}
            choose={(p) => setProvider(p as AgentProvider | "")}
          />
        )}
      </header>
      {Object.entries(groups).map(
        ([name, members]) =>
          members.length > 0 && (
            <section className={"panel compact-list " + name.toLowerCase()} key={name}>
              <h3>
                {name} <small>{members.length}</small>
              </h3>
              {members.map((agent) => (
                <ProcessRow
                  key={agent.id}
                  agent={agent}
                  host={host}
                  thread={threads.get(agent.id)}
                  stop={() => setStopping(agent)}
                />
              ))}
            </section>
          ),
      )}
      {!agents.length && <p>No coding agents are running.</p>}
      {stopping && (
        <StopDialog
          agent={stopping}
          gone={!agents.some((a) => a.id === stopping.id)}
          thread={threads.get(stopping.id)}
          close={() => setStopping(undefined)}
        />
      )}
    </>
  );
}
