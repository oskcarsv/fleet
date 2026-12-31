import { useState } from "react";
import type { ProcessInfo, SystemTelemetry } from "../../../../shared/types";
import { Meter, share } from "../../components/Meter";
import { Modal } from "../../components/Modal";
import { duration } from "../../lib/format";

export function Metrics({ telemetry: t }: { telemetry: SystemTelemetry }) {
  const [processes, setProcesses] = useState(false);
  return (
    <>
      <div className="metrics">
        <Meter name="CPU" value={t.cpuPercent.toFixed(1) + "%"} percent={t.cpuPercent} />
        <Meter name="Memory" {...share(t.memoryUsedBytes, t.memoryTotalBytes)} />
        <Meter name="Disk" {...share(t.diskUsedBytes, t.diskTotalBytes)} />
      </div>
      <header>
        <small title={new Date(t.collectedAt).toLocaleString()}>
          Up {duration(t.uptimeSeconds)}{" "}
          {t.batteryPercent != null && (
            <span className="battery">
              {t.batteryPercent}% {t.batteryCharging ? "charging" : ""}
            </span>
          )}
        </small>
        <button className="processes" onClick={() => setProcesses(true)}>
          Top processes ›
        </button>
        {processes && <Processes list={t.topProcesses} close={() => setProcesses(false)} />}
      </header>
    </>
  );
}

const columns = { cpuPercent: "CPU", memPercent: "RAM" } as const;
type Column = keyof typeof columns;

function Processes({ list, close }: { list: ProcessInfo[]; close: () => void }) {
  const [sort, setSort] = useState<Column>("cpuPercent");
  return (
    <Modal sheet title="Top processes" close={close}>
      <table>
        <thead>
          <tr>
            <th>Process</th>
            {(Object.keys(columns) as Column[]).map((column) => (
              <th key={column}>
                <button aria-pressed={sort === column} onClick={() => setSort(column)}>
                  {columns[column]} ↓
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...list]
            .sort((a, b) => b[sort] - a[sort])
            .map((p) => (
              <tr key={p.pid}>
                <td>{p.name}</td>
                <td>{p.cpuPercent}%</td>
                <td>{p.memPercent}%</td>
              </tr>
            ))}
        </tbody>
      </table>
    </Modal>
  );
}
