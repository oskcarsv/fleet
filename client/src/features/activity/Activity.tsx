import { useState } from "react";
import type { DeviceId } from "../../../../shared/types";
import { DeviceIcon } from "../../components/DeviceIcon";
import { Loading } from "../../components/Loading";
import { Menu } from "../../components/Menu";
import { Meter, share } from "../../components/Meter";
import type { Fleet } from "../../hooks/useFleet";
import { useLatency } from "../../hooks/useLatency";
import { duration, size } from "../../lib/format";

type Data = Pick<Fleet, "devices" | "stats" | "errors" | "traffic">;
type Device = NonNullable<Data["devices"]>[number];
/** Bytes per second, as the device itself would count them. */
interface Flow {
  up: number;
  down: number;
}

/** The host counts what it exchanges with each device, so its own traffic is the sum of those. */
function flowOf(device: Device, traffic: Data["traffic"]): Flow | undefined {
  const known = (traffic?.devices ?? []).flatMap((d) =>
    d.online && !d.isHost && d.sentPerSecond !== null && d.receivedPerSecond !== null
      ? [{ id: d.id, sent: d.sentPerSecond, received: d.receivedPerSecond }]
      : [],
  );
  if (device.isHost)
    return known.length
      ? { up: known.reduce((sum, d) => sum + d.sent, 0), down: known.reduce((sum, d) => sum + d.received, 0) }
      : undefined;
  const own = known.find((d) => d.id === device.id);
  return own && { up: own.received, down: own.sent };
}

/** All machines side by side, whatever the selected device is. */
export function Activity({ devices, stats, errors, traffic }: Data) {
  const [only, setOnly] = useState<DeviceId | "">("");
  useLatency((devices ?? []).filter((d) => d.online && !d.isHost).map((d) => d.id));
  if (!devices) return <Loading />;
  // The machine may have left the fleet.
  const chosen = devices.some((d) => d.id === only) ? only : "";
  const shown = devices.filter((d) => !chosen || d.id === chosen);
  return (
    <section className="panel activity" aria-label="Activity">
      <header>
        <h2>Activity</h2>
        <Menu
          label="Machine"
          items={{ "": "All machines", ...Object.fromEntries(devices.map((d) => [d.id, d.name])) }}
          value={chosen}
          choose={(id) => setOnly(id as DeviceId | "")}
        />
      </header>
      {shown.map((device) => (
        <article key={device.id} aria-label={device.name}>
          <h3>
            <DeviceIcon device={device} />
            <span>
              {device.name}
              <small>{device.online ? "Online" : "Offline"}</small>
            </span>
          </h3>
          <Load device={device} telemetry={stats[device.id]} error={errors[device.id]} />
          <Facts
            device={device}
            uptime={device.online && !errors[device.id] ? stats[device.id]?.uptimeSeconds : undefined}
            flow={device.online ? flowOf(device, traffic) : undefined}
          />
        </article>
      ))}
    </section>
  );
}

function Load({
  device,
  telemetry: t,
  error,
}: {
  device: Device;
  telemetry?: Data["stats"][string];
  error?: Data["errors"][string];
}) {
  if (!device.supportsTelemetry)
    return <p>No telemetry. {device.os} does not share its load, so only its connection is shown.</p>;
  if (!device.online) return <p>No telemetry while it is offline.</p>;
  if (error)
    return (
      <p>
        No telemetry. {error.code === "ssh_unreachable" ? "Enable Remote Login on this Mac." : error.message}
      </p>
    );
  if (!t) return <p>Waiting for the first reading</p>;
  return (
    <div className="load">
      <Meter name="CPU" value={t.cpuPercent.toFixed(1) + "%"} percent={t.cpuPercent} />
      <Meter name="Memory" {...share(t.memoryUsedBytes, t.memoryTotalBytes)} />
      <Meter name="Disk" {...share(t.diskUsedBytes, t.diskTotalBytes)} />
    </div>
  );
}

function Facts({ device, uptime, flow }: { device: Device; uptime?: number; flow?: Flow }) {
  const latency = device.isHost ? "Host" : device.latencyMs === null ? "—" : device.latencyMs + " ms";
  return (
    <dl>
      <div>
        <dt>Uptime</dt>
        <dd>{uptime === undefined ? "—" : duration(uptime)}</dd>
      </div>
      <div>
        <dt>Latency</dt>
        <dd>{device.online ? latency : "—"}</dd>
      </div>
      <div title="Between this device and the host, through Tailscale">
        <dt>Network</dt>
        <dd>{flow ? `↑ ${size(flow.up)}/s ↓ ${size(flow.down)}/s` : "—"}</dd>
      </div>
    </dl>
  );
}
