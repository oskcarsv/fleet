import type { DeviceTraffic } from "../../../../shared/types";
import { size } from "../../lib/format";
import { Sparkline } from "./Sparkline";
import { throughput } from "./throughput";

export function TrafficRow({ device }: { device: DeviceTraffic }) {
  const rate = throughput(device);
  return (
    <div className="traffic-row">
      <header>
        <h3>{device.name}</h3>
        <span className="badge" data-idle={!device.path}>
          {device.path === "direct" ? "Direct" : device.path === "relay" ? "Relay" : "Idle"}
        </span>
        <span>{rate === null ? "—" : size(rate) + "/s"}</span>
      </header>
      <Sparkline history={device.history} />
      <small>
        <span className="sent">Sent {size(device.sentBytes)}</span>
        <span className="received">Received {size(device.receivedBytes)}</span>
      </small>
    </div>
  );
}
