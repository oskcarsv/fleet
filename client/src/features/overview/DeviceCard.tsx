import { useState } from "react";
import { Activity, Monitor, Power, SquareTerminal } from "lucide-react";
import type { FleetDevice, PowerAction, SystemTelemetry } from "../../../../shared/types";
import { CopyButton } from "../../components/CopyButton";
import { Hardware } from "../../components/Hardware";
import { Loading } from "../../components/Loading";
import { Menu } from "../../components/Menu";
import { useDeviceActions } from "../../hooks/useDeviceActions";
import type { TelemetryError } from "../../hooks/useFleet";
import { isMac } from "../../lib/devices";
import { Metrics } from "./Metrics";
import { PowerDialog } from "./PowerDialog";

interface Props {
  device: FleetDevice;
  /** Position on small screens, where both columns become one. */
  order: number;
  selected: boolean;
  telemetry?: SystemTelemetry;
  error?: TelemetryError;
}

export function DeviceCard({ device, order, selected, telemetry, error }: Props) {
  const [action, setAction] = useState<PowerAction>();
  const { busy, result, latency, ping, power } = useDeviceActions(device);
  return (
    <article
      style={{ order }}
      aria-current={selected || undefined}
      className={"panel device " + (device.online ? "online" : "offline")}
    >
      <header>
        <Hardware device={device} />
        <div className="grow">
          <small>
            {device.os}
            {device.isHost ? " · Host" : ""}
          </small>
          <h2>{device.name}</h2>
          <span className={"badge" + (device.online ? " good" : "")}>
            {device.online ? "Online" : "Offline"}
          </span>
        </div>
        <button className="ping" disabled={busy} onClick={ping}>
          <Activity />
          {latency != null ? latency + " ms" : "Ping"}
        </button>
      </header>
      <div className="addresses">
        {device.tailscaleIp ? <CopyButton show value={device.tailscaleIp} /> : <small>IP unavailable</small>}
        {device.dnsName ? <CopyButton show value={device.dnsName} /> : <small>DNS unavailable</small>}
      </div>
      {!device.online && (
        <small>Last seen {device.lastSeen ? new Date(device.lastSeen).toLocaleString() : "unknown"}</small>
      )}
      {device.supportsTelemetry && device.online && <Telemetry telemetry={telemetry} error={error} />}
      {isMac(device.id) && <Actions device={device} busy={busy} choose={setAction} />}
      {result && <p role="status">{result}</p>}
      {action && (
        <PowerDialog
          device={device}
          action={action}
          close={() => setAction(undefined)}
          confirm={() => {
            setAction(undefined);
            power(action);
          }}
        />
      )}
    </article>
  );
}

function Telemetry({ telemetry, error }: Pick<Props, "telemetry" | "error">) {
  if (error?.code === "ssh_unreachable")
    return (
      <p role="status">
        Enable Remote Login on this Mac for telemetry
        <small>System Settings › General › Sharing</small>
      </p>
    );
  if (error) return <p role="status">{error.message}</p>;
  return telemetry ? <Metrics telemetry={telemetry} /> : <Loading />;
}

function Actions({
  device,
  busy,
  choose,
}: {
  device: FleetDevice;
  busy: boolean;
  choose: (action: PowerAction) => void;
}) {
  return (
    <div className="row actions">
      {device.online && device.supportsVnc && (
        <a href={"#screen/" + device.id}>
          <Monitor />
          Screen
        </a>
      )}
      {device.online && device.supportsTerminal && (
        <a href={"#terminal/" + device.id}>
          <SquareTerminal />
          Terminal
        </a>
      )}
      <Menu
        label={"Power actions for " + device.name}
        disabled={busy}
        choose={(action) => choose(action as PowerAction)}
        items={
          device.online
            ? { lock: "Lock screen", sleep: "Sleep", restart: "Restart", wake: "Wake" }
            : { wake: "Wake" }
        }
      >
        <Power />
        {device.online ? "Power" : "Wake"}
      </Menu>
    </div>
  );
}
