import type {
  DeviceId,
  DeviceTraffic,
  TrafficPath,
  TrafficSample,
  TrafficState,
} from "../../shared/types.ts";
import { matchFleetNodes, parseTailscaleStatus } from "../tailscale/status.ts";

const HISTORY = 40;
/** After a longer pause an average would hide what happened, so start again. */
const MAX_GAP_MS = 15_000;
const MIN_GAP_MS = 500;

export interface Counters {
  at: number;
  sent: number;
  received: number;
}

export function trafficPath(node: Record<string, unknown>): TrafficPath {
  if (typeof node.CurAddr === "string" && node.CurAddr !== "") return "direct";
  if (typeof node.PeerRelay === "string" && node.PeerRelay !== "") return "relay";
  // "Relay" names the home region even for idle devices, so it needs a session.
  return node.Active === true && typeof node.Relay === "string" && node.Relay !== "" ? "relay" : null;
}

/** Bytes per second between two readings, null when they cannot be compared. */
export function rate(before: Counters | undefined, now: Counters): TrafficSample | null {
  if (!before) return null;
  const elapsed = now.at - before.at;
  // Tailscale starts counting at zero again after a restart or an idle time.
  if (elapsed <= 0 || elapsed > MAX_GAP_MS || now.sent < before.sent || now.received < before.received) {
    return null;
  }
  return {
    at: new Date(now.at).toISOString(),
    sent: Math.round(((now.sent - before.sent) * 1000) / elapsed),
    received: Math.round(((now.received - before.received) * 1000) / elapsed),
  };
}

const bytes = (value: unknown) => (typeof value === "number" && value > 0 ? value : 0);

export class TrafficMonitor {
  #last = new Map<DeviceId, Counters>();
  #history = new Map<DeviceId, TrafficSample[]>();
  #current = new Map<DeviceId, TrafficSample | null>();

  /** Takes the parsed output of `tailscale status --json`, null if it failed. */
  record(status: unknown, at = Date.now()): TrafficState {
    if ((status as { BackendState?: unknown } | null)?.BackendState !== "Running") {
      this.#last.clear();
      this.#history.clear();
      this.#current.clear();
      return { available: false, devices: [] };
    }
    const nodes = matchFleetNodes(status);
    const devices = parseTailscaleStatus(status).map((device): DeviceTraffic => {
      const node = nodes.get(device.id)?.node ?? {};
      const now = { at, sent: bytes(node.TxBytes), received: bytes(node.RxBytes) };
      const before = this.#last.get(device.id);
      let history = this.#history.get(device.id) ?? [];
      if (!device.online) {
        // Counters from before a pause say nothing about the rate after it.
        this.#last.delete(device.id);
        this.#current.delete(device.id);
        this.#history.delete(device.id);
        history = [];
      } else if (!before || at - before.at >= MIN_GAP_MS || at < before.at) {
        // Two requests at the same moment must not add a meaningless reading.
        const sample = rate(before, now);
        const paused = !before || at - before.at > MAX_GAP_MS || at < before.at;
        history = sample ? [...history, sample].slice(-HISTORY) : paused ? [] : history;
        this.#current.set(device.id, sample);
        this.#last.set(device.id, now);
        this.#history.set(device.id, history);
      }
      const latest = this.#current.get(device.id);
      return {
        id: device.id,
        name: device.name,
        isHost: device.isHost,
        online: device.online,
        path: device.online && !device.isHost ? trafficPath(node) : null,
        sentBytes: now.sent,
        receivedBytes: now.received,
        sentPerSecond: latest?.sent ?? null,
        receivedPerSecond: latest?.received ?? null,
        history,
      };
    });
    return { available: true, devices };
  }
}
