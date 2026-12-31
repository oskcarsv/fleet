import { isIP } from "node:net";
import type { DeviceId, DeviceOS, FleetDevice } from "../../shared/types.ts";
import { isTailscaleIp, normalizeIp } from "../security/ip.ts";

interface DeviceSpec {
  readonly id: DeviceId;
  readonly name: string;
  readonly defaultOs: DeviceOS;
  readonly pattern: RegExp;
  readonly supportsMac: boolean;
}

const FLEET_DEVICE_SPECS: readonly DeviceSpec[] = [
  {
    id: "mac-mini",
    name: "Mac mini",
    defaultOs: "macOS",
    pattern: /mac-?mini/,
    supportsMac: true,
  },
  {
    id: "macbook-air",
    name: "MacBook Air",
    defaultOs: "macOS",
    pattern: /macbook-?air/,
    supportsMac: true,
  },
  {
    id: "ipad-air",
    name: "iPad Air",
    defaultOs: "iOS",
    pattern: /ipad/,
    supportsMac: false,
  },
  {
    id: "iphone",
    name: "iPhone 17 Pro",
    defaultOs: "iOS",
    pattern: /iphone/,
    supportsMac: false,
  },
];

function unwrapStatusObject(raw: unknown): Record<string, unknown> | null {
  let value: unknown = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function stripTrailingDots(value: string): string {
  return value.trim().replace(/\.+$/, "");
}

function normalizeMatchLabel(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function matchDeviceIdFromLabel(label: string): DeviceId | null {
  const normalized = normalizeMatchLabel(label);
  if (!normalized) {
    return null;
  }
  for (const spec of FLEET_DEVICE_SPECS) {
    if (spec.pattern.test(normalized)) {
      return spec.id;
    }
  }
  return null;
}

/**
 * Goes by the name in Tailscale. Each machine reports its host name itself and could claim
 * any, so that one counts only for this Mac, or while there is no name in Tailscale.
 */
function matchNodeDeviceId(node: Record<string, unknown>, isHost: boolean): DeviceId | null {
  const dnsName = typeof node.DNSName === "string" ? stripTrailingDots(node.DNSName) : "";
  const match = matchDeviceIdFromLabel(dnsName.split(".")[0] ?? "");
  if (match === null && (isHost || dnsName === "") && typeof node.HostName === "string") {
    return matchDeviceIdFromLabel(node.HostName);
  }
  return match;
}

function parseDeviceOs(rawOs: unknown, fallback: DeviceOS): DeviceOS {
  if (typeof rawOs !== "string" || rawOs.trim() === "") {
    return fallback;
  }
  const lower = rawOs.trim().toLowerCase();
  if (lower === "macos" || lower === "darwin") {
    return "macOS";
  }
  if (lower === "ios" || lower === "ipados") {
    return "iOS";
  }
  return "unknown";
}

/** The IPv4 and IPv6 addresses of a machine on the tailnet. */
function tailscaleIps(node: Record<string, unknown>): string[] {
  const entries: unknown[] = Array.isArray(node.TailscaleIPs) ? node.TailscaleIPs : [];
  const ips = entries.filter((entry) => typeof entry === "string").map(normalizeIp);
  return [...new Set(ips.filter(isTailscaleIp))];
}

function parseLastSeen(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "0001-01-01T00:00:00Z") {
    return null;
  }
  return trimmed;
}

function createPlaceholderDevice(spec: DeviceSpec): FleetDevice {
  return {
    id: spec.id,
    name: spec.name,
    dnsName: "",
    tailscaleIp: "",
    os: spec.defaultOs,
    online: false,
    isHost: false,
    lastSeen: null,
    latencyMs: null,
    supportsVnc: spec.supportsMac,
    supportsTerminal: spec.supportsMac,
    supportsTelemetry: spec.supportsMac,
  };
}

/** The domain of this tailnet, such as "tailnet.ts.net", null when unknown. */
function tailnetSuffix(status: Record<string, unknown>): string | null {
  const suffix = asRecord(status.CurrentTailnet)?.MagicDNSSuffix ?? status.MagicDNSSuffix;
  return typeof suffix === "string" && suffix !== "" ? stripTrailingDots(suffix).toLowerCase() : null;
}

const isTagged = (node: Record<string, unknown>) => Array.isArray(node.Tags) && node.Tags.length > 0;

/**
 * Machines of other people choose their own names, so they could pose as a fleet device: those
 * shared from another tailnet, and those of other users of this one. Tagged machines belong to
 * no user; only an administrator can approve a tag.
 */
function isForeign(
  node: Record<string, unknown>,
  self: Record<string, unknown> | null,
  suffix: string | null,
): boolean {
  if (node.ShareeNode === true) {
    return true;
  }
  const dnsName = typeof node.DNSName === "string" ? stripTrailingDots(node.DNSName).toLowerCase() : "";
  if (suffix !== null && !dnsName.endsWith(`.${suffix}`)) {
    return true;
  }
  if (self === null || typeof self.UserID !== "number" || isTagged(self) || isTagged(node)) {
    return false;
  }
  return node.UserID !== self.UserID;
}

export interface MatchedCandidate {
  node: Record<string, unknown>;
  isHost: boolean;
  online: boolean;
}

/** Every entry that stands for a fleet device, this Mac first. A replaced phone may have left an old one. */
function fleetNodes(status: Record<string, unknown>): (MatchedCandidate & { id: DeviceId })[] {
  const running = status.BackendState === "Running";
  const suffix = tailnetSuffix(status);
  const self = asRecord(status.Self);
  const peers = Object.values(asRecord(status.Peer) ?? {})
    .map(asRecord)
    .filter((node) => node !== null && !isForeign(node, self, suffix));
  return [self, ...peers].flatMap((node) => {
    if (node === null) return [];
    const isHost = node === self;
    const id = matchNodeDeviceId(node, isHost);
    const online = running && (isHost ? node.Online !== false : node.Online === true);
    return id === null ? [] : [{ id, node, isHost, online }];
  });
}

/** The raw `tailscale status` entry of each fleet device that is on the tailnet. */
export function matchFleetNodes(raw: unknown): Map<DeviceId, MatchedCandidate> {
  const matched = new Map<DeviceId, MatchedCandidate>();
  for (const { id, ...candidate } of fleetNodes(unwrapStatusObject(raw) ?? {})) {
    const existing = matched.get(id);
    // Prefer an online entry over an offline one, but nothing takes the place of this Mac.
    if (!existing || (candidate.online && !existing.online && !existing.isHost)) {
      matched.set(id, candidate);
    }
  }
  return matched;
}

/**
 * Which device each address belongs to, for all entries of the four devices, online or not:
 * Tailscale can be late to notice that one is back. Null while Tailscale is not running.
 */
export function fleetAddresses(raw: unknown): Map<string, DeviceId> | null {
  const status = unwrapStatusObject(raw);
  if (status?.BackendState !== "Running") {
    return null;
  }
  return new Map(fleetNodes(status).flatMap(({ id, node }) => tailscaleIps(node).map((ip) => [ip, id])));
}

export function parseTailscaleStatus(raw: unknown): FleetDevice[] {
  const matched = matchFleetNodes(raw);
  return FLEET_DEVICE_SPECS.map((spec) => {
    const match = matched.get(spec.id);
    if (!match) {
      return createPlaceholderDevice(spec);
    }
    const dnsName = typeof match.node.DNSName === "string" ? stripTrailingDots(match.node.DNSName) : "";
    return {
      id: spec.id,
      name: spec.name,
      dnsName,
      tailscaleIp: tailscaleIps(match.node).find((ip) => isIP(ip) === 4) ?? "",
      os: parseDeviceOs(match.node.OS, spec.defaultOs),
      online: match.online,
      isHost: match.isHost,
      lastSeen: parseLastSeen(match.node.LastSeen),
      latencyMs: null,
      supportsVnc: spec.supportsMac,
      supportsTerminal: spec.supportsMac,
      supportsTelemetry: spec.supportsMac,
    };
  });
}

export function findSelfTailscaleIps(raw: unknown): string[] {
  return tailscaleIps(asRecord(unwrapStatusObject(raw)?.Self) ?? {});
}

export function findSelfDnsName(raw: unknown): string | null {
  const status = unwrapStatusObject(raw);
  if (status === null) {
    return null;
  }
  const selfNode = asRecord(status.Self);
  if (selfNode === null || typeof selfNode.DNSName !== "string") {
    return null;
  }
  const cleaned = stripTrailingDots(selfNode.DNSName);
  return cleaned.length > 0 ? cleaned : null;
}
