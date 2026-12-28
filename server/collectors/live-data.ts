import type { DeviceId, FleetDevice, SystemTelemetry } from "../../shared/types.ts";
import { shareWhilePending } from "../lib/share.ts";
import type { Network } from "../tailscale/network.ts";
import { AgentMonitor } from "./agents/monitor.ts";
import { readT3 } from "./t3.ts";
import { collectTelemetry } from "./telemetry.ts";
import { TrafficMonitor } from "./traffic.ts";

/**
 * The readings that the dashboard shows. Simultaneous requests share one
 * reading, so more clients do not mean more work.
 */
export class LiveData {
  readonly agents = new AgentMonitor();
  readonly #network: Network;
  readonly #trafficMonitor = new TrafficMonitor();
  readonly #telemetry = new Map<DeviceId, () => Promise<SystemTelemetry>>();

  constructor(network: Network) {
    this.#network = network;
  }

  readonly traffic = shareWhilePending(async () => this.#trafficMonitor.record(await this.#network.status()));

  readonly t3 = shareWhilePending(() => readT3(this.#network.selfDnsName));

  telemetry({ id }: FleetDevice): Promise<SystemTelemetry> {
    let collect = this.#telemetry.get(id);
    if (!collect) {
      collect = shareWhilePending(async () => collectTelemetry(await this.#network.device(id)));
      this.#telemetry.set(id, collect);
    }
    return collect();
  }
}
