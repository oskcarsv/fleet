import { access } from "node:fs/promises";
import type { DeviceId, FleetDevice } from "../shared/types.ts";
import {
  SecurityError,
  findSelfDnsName,
  findSelfTailscaleIps,
  normalizeIp,
  parseTailscaleStatus,
} from "../shared/security.ts";
import { run } from "./exec.ts";

const CLI_FALLBACK = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
const CACHE_MS = 4000;

export async function tailscale(args: string[], timeoutMs: number) {
  try {
    return await run("tailscale", args, { timeoutMs });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await access(CLI_FALLBACK);
    return run(CLI_FALLBACK, args, { timeoutMs });
  }
}

export class Network {
  selfIps: string[] = [];
  selfDnsName: string | null = null;
  #devices: FleetDevice[] = parseTailscaleStatus(null);
  #latency = new Map<DeviceId, number | null>();
  #fetchedAt = 0;
  #pending: Promise<void> | null = null;
  #lastError = "";

  async refresh(force = false): Promise<FleetDevice[]> {
    if (force || Date.now() - this.#fetchedAt > CACHE_MS) {
      this.#pending ??= this.#load().finally(() => {
        this.#pending = null;
      });
      await this.#pending;
    }
    return this.devices;
  }

  get devices(): FleetDevice[] {
    return this.#devices.map((device) => ({
      ...device,
      latencyMs: device.online ? (this.#latency.get(device.id) ?? null) : null,
    }));
  }

  async #load(): Promise<void> {
    let status: unknown = null;
    try {
      const result = await tailscale(["status", "--json"], 5000);
      status = JSON.parse(result.stdout);
      this.#lastError = "";
    } catch (error) {
      const message = (error as Error).message;
      if (message !== this.#lastError) console.error(`tailscale status failed: ${message}`);
      this.#lastError = message;
    }
    this.#devices = parseTailscaleStatus(status);
    // Fleet runs on the Mac mini, which stays usable while Tailscale is down.
    const host =
      this.#devices.find((device) => device.isHost) ??
      this.#devices.find((device) => device.id === "mac-mini");
    if (host) Object.assign(host, { isHost: true, online: true });
    this.selfIps = findSelfTailscaleIps(status);
    this.selfDnsName = findSelfDnsName(status);
    this.#fetchedAt = Date.now();
  }

  get hostDevice(): FleetDevice {
    const host = this.#devices.find((device) => device.isHost);
    if (!host) throw new SecurityError("Host device is unknown", "no_host", 503);
    return host;
  }

  async device(id: string | null | undefined): Promise<FleetDevice> {
    const device = (await this.refresh()).find((d) => d.id === id);
    if (!device) throw new SecurityError("Unknown device", "unknown_device", 404);
    return device;
  }

  /** One of the two Macs; iOS devices expose no shell, screen or files. */
  async mac(id: string | null | undefined): Promise<FleetDevice> {
    const device = await this.device(id);
    if (!device.supportsTerminal) {
      throw new SecurityError(`${device.name} does not support this`, "unsupported_device", 400);
    }
    return device;
  }

  deviceForIp(ip: string): FleetDevice | null {
    const address = normalizeIp(ip);
    if (address === "::1" || address.startsWith("127.")) return this.hostDevice;
    return this.#devices.find((device) => device.tailscaleIp === address) ?? null;
  }

  async ping(id: string): Promise<number | null> {
    const device = await this.device(id);
    if (device.isHost) {
      this.#latency.set(device.id, 0);
      return 0;
    }
    if (!device.online || !device.tailscaleIp) return null;
    let latency: number | null = null;
    try {
      const { stdout } = await tailscale(
        ["ping", "--c", "2", "--timeout", "3s", device.tailscaleIp],
        8000,
      );
      latency = parsePing(stdout);
    } catch {
      // No answer in time is a normal result for a sleeping device.
    }
    this.#latency.set(device.id, latency);
    return latency;
  }
}

/** Last reply wins: the first one often includes connection setup. */
export function parsePing(output: string): number | null {
  const last = [...output.matchAll(/^pong from .* in ([\d.]+)(ms|s)\s*$/gm)].at(-1);
  if (!last) return null;
  return Math.round(Number(last[1]) * (last[2] === "s" ? 1000 : 1));
}
