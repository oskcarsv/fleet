import { useState } from "react";
import type { CodingAgentSession, DeviceId } from "../../../../shared/types";
import { Loading } from "../../components/Loading";
import { Menu } from "../../components/Menu";
import { AgentCard, healthNames } from "./AgentCard";

export function Processes({ agents, host }: { agents?: CodingAgentSession[]; host: DeviceId }) {
  const [health, setHealth] = useState(""),
    [provider, setProvider] = useState("");
  if (!agents) return <Loading />;
  const list = agents
    .filter((a) => (!health || health === a.health) && (!provider || provider === a.provider))
    .sort((a, b) => Number(b.health === "stalled") - Number(a.health === "stalled"));
  const count = (state: string) => agents.filter((a) => a.health === state).length;
  return (
    <>
      <div className="row">
        <Menu
          label="Provider"
          items={{
            "": "All providers (" + agents.length + ")",
            ...Object.fromEntries(agents.map((a) => [a.provider, a.provider])),
            ...(provider && { [provider]: provider }), // Its last agent may have ended.
          }}
          value={provider}
          choose={setProvider}
        />
        <Menu
          label="Health"
          items={{
            "": "All states",
            ...Object.fromEntries(
              Object.entries(healthNames).map(([state, name]) => [state, name + " (" + count(state) + ")"]),
            ),
          }}
          value={health}
          choose={setHealth}
        />
      </div>
      <div className="grid">
        {list.map((agent) => (
          <AgentCard key={agent.id} agent={agent} host={host} />
        ))}
      </div>
      {!list.length && <p>No matching agents.</p>}
    </>
  );
}
