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

function matchPeerDeviceId(node: Record<string, unknown>): DeviceId | null {
  if (typeof node.DNSName === "string") {
    const cleanDns = stripTrailingDots(node.DNSName);
    const firstLabel = cleanDns.split(".")[0] ?? "";
    const dnsMatch = matchDeviceIdFromLabel(firstLabel);
    if (dnsMatch !== null) {
      return dnsMatch;
    }
  }
  if (typeof node.HostName === "string") {
    return matchDeviceIdFromLabel(node.HostName);
  }
  return null;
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

function extractIpv4TailscaleIp(node: Record<string, unknown>): string {
  if (!Array.isArray(node.TailscaleIPs)) {
    return "";
  }
  for (const entry of node.TailscaleIPs) {
    if (typeof entry !== "string") {
      continue;
    }
    const normalized = normalizeIp(entry);
    if (isIP(normalized) === 4 && isTailscaleIp(normalized)) {
      return normalized;
    }
  }
  return "";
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

/** Machines shared from another tailnet choose their own names, so they could pose as a fleet device. */
function isForeign(node: Record<string, unknown>, suffix: string | null): boolean {
  if (node.ShareeNode === true) {
    return true;
  }
  if (suffix === null || typeof node.DNSName !== "string" || node.DNSName === "") {
    return false;
  }
  return !stripTrailingDots(node.DNSName).toLowerCase().endsWith(`.${suffix}`);
}

export interface MatchedCandidate {
  node: Record<string, unknown>;
  isHost: boolean;
  online: boolean;
}

/** The raw `tailscale status` entry of each fleet device that is on the tailnet. */
export function matchFleetNodes(raw: unknown): Map<DeviceId, MatchedCandidate> {
  const matched = new Map<DeviceId, MatchedCandidate>();
  const status = unwrapStatusObject(raw);
  if (status === null) {
    return matched;
  }
  const backendRunning = status.BackendState === "Running";
  const suffix = tailnetSuffix(status);

  const consider = (node: Record<string, unknown>, isHost: boolean): void => {
    const deviceId = matchPeerDeviceId(node);
    if (deviceId === null) {
      return;
    }
    const nodeOnline = isHost ? node.Online !== false : node.Online === true;
    const online = backendRunning && nodeOnline;
    const candidate: MatchedCandidate = { node, isHost, online };
    const existing = matched.get(deviceId);
    if (!existing) {
      matched.set(deviceId, candidate);
      return;
    }
    // Prefer an online entry over an offline one; if tied, prefer Self (isHost).
    if (candidate.online && !existing.online) {
      matched.set(deviceId, candidate);
    } else if (candidate.online === existing.online && candidate.isHost && !existing.isHost) {
      matched.set(deviceId, candidate);
    }
  };

  const selfNode = asRecord(status.Self);
  if (selfNode !== null) {
    consider(selfNode, true);
  }

  const peersObj = asRecord(status.Peer);
  if (peersObj !== null) {
    for (const peerValue of Object.values(peersObj)) {
      const peerNode = asRecord(peerValue);
      if (peerNode !== null && !isForeign(peerNode, suffix)) {
        consider(peerNode, false);
      }
    }
  }

  return matched;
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
      tailscaleIp: extractIpv4TailscaleIp(match.node),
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
  const status = unwrapStatusObject(raw);
  if (status === null) {
    return [];
  }
  const selfNode = asRecord(status.Self);
  if (selfNode === null || !Array.isArray(selfNode.TailscaleIPs)) {
    return [];
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of selfNode.TailscaleIPs) {
    if (typeof entry !== "string") {
      continue;
    }
    const normalized = normalizeIp(entry);
    if (isTailscaleIp(normalized) && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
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
