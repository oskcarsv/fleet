import type { Fleet } from "../../hooks/useFleet";
import { Processes } from "./Processes";
import { Threads } from "./Threads";

export function Agents({ agents, t3, devices }: Pick<Fleet, "agents" | "t3" | "devices">) {
  const host = devices?.find((d) => d.isHost)?.id ?? "mac-mini";
  return (
    <>
      {t3 && t3.threads.length > 0 && <Threads threads={t3.threads} host={host} />}
      <h2>Processes</h2>
      <Processes agents={agents} host={host} />
    </>
  );
}
