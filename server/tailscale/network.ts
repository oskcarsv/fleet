import type { DeviceId, FleetDevice } from "../../shared/types.ts";
import { HttpError } from "../lib/errors.ts";
import { run } from "../lib/exec.ts";
import { rememberMac } from "../lib/settings.ts";
import { shareWhilePending } from "../lib/share.ts";
import { isLoopbackIp, normalizeIp } from "../security/ip.ts";
import { tailscale } from "./cli.ts";
import {
  fleetAddresses,
  findSelfDnsName,
  findSelfTailscaleIps,
  matchFleetNodes,
  parseTailscaleStatus,
} from "./status.ts";

const CACHE_MS = 4000;

/** The four devices and what Tailscale knows about them. */
export class Network {
  selfIps: string[] = [];
  selfDnsName: string | null = null;
  #devices: FleetDevice[] = parseTailscaleStatus(null);
  #addresses = new Map<string, DeviceId>();
  #lastRefused = "";
  #latency = new Map<DeviceId, number | null>();
  readonly #pings = new Map<DeviceId, Promise<number | null>>();
  #fetchedAt = -Infinity;
  #lastError = "";
  #macLookup = "";
  readonly #loadOnce = shareWhilePending(() => this.#load());

  async refresh(force = false): Promise<FleetDevice[]> {
    if (force || performance.now() - this.#fetchedAt > CACHE_MS) {
      await this.#loadOnce();
    }
    return this.devices;
  }

  get devices(): FleetDevice[] {
    return this.#devices.map((device) => ({
      ...device,
      latencyMs: device.online ? (this.#latency.get(device.id) ?? null) : null,
    }));
  }

  /** The parsed `tailscale status --json`, null when Tailscale does not answer. */
  async status(): Promise<unknown> {
    try {
      const result = await tailscale(["status", "--json"], 5000);
      const status: unknown = JSON.parse(result.stdout);
      this.#lastError = "";
      return status;
    } catch (error) {
      const message = (error as Error).message;
      if (message !== this.#lastError) console.error(`tailscale status failed: ${message}`);
      this.#lastError = message;
      return null;
    }
  }

  /**
   * While the other Mac is on the same local network, the ARP table holds the
   * address that wakes it. This needs no access to that Mac.
   */
  async #learnMac(status: unknown): Promise<void> {
    for (const [id, { node, isHost, online }] of matchFleetNodes(status)) {
      if (isHost || !online || (id !== "mac-mini" && id !== "macbook-air")) continue;
      const address = lanAddress(node.CurAddr);
      if (!address || address === this.#macLookup) continue;
      const { stdout } = await run("/usr/sbin/arp", ["-n", address], { timeoutMs: 3000 });
      const mac = / at ([0-9a-f:]+) on /i.exec(stdout)?.[1];
      if (!mac) continue;
      this.#macLookup = address;
      rememberMac(id, mac);
    }
  }

  async #load(): Promise<void> {
    const status = await this.status();
    this.#learnMac(status).catch(() => {}); // Only a convenience.
    this.#devices = parseTailscaleStatus(status);
    // Fleet runs on the Mac mini, which stays usable while Tailscale is down.
    const host =
      this.#devices.find((device) => device.isHost) ??
      this.#devices.find((device) => device.id === "mac-mini");
    if (host) Object.assign(host, { isHost: true, online: true });
    // What was measured before says nothing about a later connection.
    for (const { id, online } of this.#devices) if (!online) this.#latency.delete(id);
    const addresses = fleetAddresses(status);
    // Without an answer the last ones stay valid. Otherwise one failure would lock every device out.
    if (addresses) {
      this.selfIps = findSelfTailscaleIps(status);
      this.selfDnsName = findSelfDnsName(status);
      for (const ip of this.selfIps) addresses.set(ip, this.hostDevice.id);
      this.#addresses = addresses;
    }
    this.#fetchedAt = performance.now();
  }

  get hostDevice(): FleetDevice {
    const host = this.#devices.find((device) => device.isHost);
    if (!host) throw new HttpError("Host device is unknown", "no_host", 503);
    return host;
  }

  async device(id: string | null | undefined): Promise<FleetDevice> {
    const device = (await this.refresh()).find((d) => d.id === id);
    if (!device) throw new HttpError("Unknown device", "unknown_device", 404);
    return device;
  }

  /** One of the two Macs; iOS devices expose no shell, screen or files. */
  async mac(id: string | null | undefined): Promise<FleetDevice> {
    const device = await this.device(id);
    if (!device.supportsTerminal) {
      throw new HttpError(`${device.name} does not support this`, "unsupported_device", 400);
    }
    return device;
  }

  deviceForIp(ip: string): FleetDevice | null {
    if (isLoopbackIp(ip)) return this.hostDevice;
    const id = this.#addresses.get(normalizeIp(ip));
    return this.#devices.find((device) => device.id === id) ?? null;
  }

  /** Whether the address is one of the four devices. */
  async admits(ip: string): Promise<boolean> {
    const known = () => isLoopbackIp(ip) || this.#addresses.has(normalizeIp(ip));
    if (known()) return true;
    await this.refresh(); // It may have joined just now.
    if (known()) return true;
    if (ip !== this.#lastRefused) console.error(`Refused ${ip}, which is not one of the four devices`);
    this.#lastRefused = ip;
    return false;
  }

  async ping(id: string): Promise<number | null> {
    const device = await this.device(id);
    if (device.isHost) {
      this.#latency.set(device.id, 0);
      return 0;
    }
    if (!device.online || !device.tailscaleIp) return null;
    // Answers could arrive in another order than the questions, so there is one at a time.
    let pending = this.#pings.get(device.id);
    if (!pending) {
      pending = this.measure(device.tailscaleIp).finally(() => this.#pings.delete(device.id));
      this.#pings.set(device.id, pending);
    }
    const latency = await pending;
    const now = this.#devices.find(({ id }) => id === device.id);
    if (now?.online && now.tailscaleIp === device.tailscaleIp) this.#latency.set(device.id, latency);
    return latency;
  }

  /** Milliseconds to an address, null without an answer. */
  protected async measure(ip: string): Promise<number | null> {
    try {
      const { stdout } = await tailscale(["ping", "--c", "2", "--timeout", "3s", ip], 8000);
      return parsePing(stdout);
    } catch {
      return null; // Normal for a sleeping device.
    }
  }
}

/** The IPv4 part of "192.168.1.2:41641", null for anything outside a private network. */
export function lanAddress(endpoint: unknown): string | null {
  const ip = typeof endpoint === "string" ? /^(\d+\.\d+\.\d+\.\d+):\d+$/.exec(endpoint)?.[1] : undefined;
  return ip && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ? ip : null;
}

/** Last reply wins: the first one often includes connection setup. */
export function parsePing(output: string): number | null {
  const last = [...output.matchAll(/^pong from .* in ([\d.]+)(ms|s)\s*$/gm)].at(-1);
  if (!last) return null;
  return Math.round(Number(last[1]) * (last[2] === "s" ? 1000 : 1));
}
