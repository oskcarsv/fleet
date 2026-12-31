import { useState } from "react";
import { flushSync } from "react-dom";
import type { AgentProvider, DeviceId } from "../../../../shared/types";
import { OnlyOn } from "../../components/OnlyOn";
import type { Fleet } from "../../hooks/useFleet";
import { linkProcesses } from "../../lib/agents";
import { deviceNames } from "../../lib/devices";
import { Apps } from "./Apps";
import { processElement } from "./ProcessRow";
import { Processes } from "./Processes";
import { Threads } from "./Threads";

interface Props extends Pick<Fleet, "agents" | "t3" | "devices"> {
  selected: DeviceId;
  choose: (device: DeviceId) => void;
}

export function Agents({ agents, t3, devices, selected, choose }: Props) {
  const [provider, setProvider] = useState<AgentProvider | "">("");
  const host = devices?.find((d) => d.isHost)?.id ?? "mac-mini";
  if (selected !== host)
    return (
      <OnlyOn devices={[host]} choose={choose}>
        Fleet sees the agents on {deviceNames[host]} only, because it runs there.
      </OnlyOn>
    );
  const links = linkProcesses(t3?.threads ?? [], agents ?? []);
  const byProcess = new Map(
    t3?.threads.flatMap((thread) => {
      const process = links.get(thread.id);
      return process ? [[process, thread] as const] : [];
    }),
  );
  function showProcess(id: string) {
    flushSync(() => setProvider("")); // The filter may hide it.
    const row = document.getElementById(processElement(id));
    row?.scrollIntoView({ block: "center" });
    row?.focus({ preventScroll: true });
  }
  return (
    <>
      {t3 && (t3.url || t3.threads.length > 0) && (
        <Threads t3={t3} host={host} links={links} showProcess={showProcess} />
      )}
      <Apps />
      <Processes
        agents={agents}
        host={host}
        threads={byProcess}
        provider={provider}
        setProvider={setProvider}
      />
    </>
  );
}
