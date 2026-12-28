import fs from "node:fs/promises";
import { BlockList, isIP } from "node:net";
import path from "node:path";
import type { DeviceId, DeviceOS, FleetDevice } from "./types.ts";

export class SecurityError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status = 403) {
    super(message);
    this.name = "SecurityError";
    this.code = code;
    this.status = status;
  }
}

const loopbackBlocks = new BlockList();
loopbackBlocks.addSubnet("127.0.0.0", 8, "ipv4");
loopbackBlocks.addAddress("::1", "ipv6");

const tailscaleBlocks = new BlockList();
tailscaleBlocks.addSubnet("100.64.0.0", 10, "ipv4");
tailscaleBlocks.addSubnet("fd7a:115c:a1e0::", 48, "ipv6");

const ipv4MappedBlock = new BlockList();
ipv4MappedBlock.addSubnet("::ffff:0:0", 96, "ipv6");

function extractMappedIpv4(ipv6: string): string | null {
  if (!ipv4MappedBlock.check(ipv6, "ipv6")) {
    return null;
  }

  // Handle dotted-quad tail, e.g. ::ffff:100.64.0.1 or 0:0:0:0:0:ffff:127.0.0.1
  const lastColon = ipv6.lastIndexOf(":");
  if (lastColon !== -1) {
    const tail = ipv6.slice(lastColon + 1);
    if (isIP(tail) === 4) {
      return tail;
    }
  }

  // Handle pure hex IPv4-mapped IPv6, e.g. ::ffff:6440:0001
  const halves = ipv6.split("::");
  if (halves.length > 2) {
    return null;
  }
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) {
    return null;
  }
  const groups = [
    ...left,
    ...Array.from({ length: missing }, () => "0"),
    ...right,
  ];
  if (groups.length !== 8) {
    return null;
  }
  const hi = Number.parseInt(groups[6] ?? "", 16);
  const lo = Number.parseInt(groups[7] ?? "", 16);
  if (Number.isNaN(hi) || Number.isNaN(lo)) {
    return null;
  }
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function normalizeIp(ip: string): string {
  let normalized = ip.trim();
  if (normalized.startsWith("[") && normalized.endsWith("]")) {
    normalized = normalized.slice(1, -1);
  }
  const zoneIndex = normalized.indexOf("%");
  if (zoneIndex !== -1) {
    normalized = normalized.slice(0, zoneIndex);
  }
  normalized = normalized.toLowerCase();

  if (normalized.startsWith("::ffff:")) {
    const candidate = normalized.slice(7);
    if (isIP(candidate) === 4) {
      return candidate;
    }
  }

  if (isIP(normalized) === 6) {
    const mapped = extractMappedIpv4(normalized);
    if (mapped !== null) {
      return mapped;
    }
  }

  return normalized;
}

export function isLoopbackIp(ip: string): boolean {
  const normalized = normalizeIp(ip);
  const version = isIP(normalized);
  if (version === 4) {
    return loopbackBlocks.check(normalized, "ipv4");
  }
  if (version === 6) {
    return loopbackBlocks.check(normalized, "ipv6");
  }
  return false;
}

export function isTailscaleIp(ip: string): boolean {
  const normalized = normalizeIp(ip);
  const version = isIP(normalized);
  if (version === 4) {
    return tailscaleBlocks.check(normalized, "ipv4");
  }
  if (version === 6) {
    return tailscaleBlocks.check(normalized, "ipv6");
  }
  return false;
}

export function isAllowedClientIp(ip: string | undefined): boolean {
  if (typeof ip !== "string" || ip.length === 0) {
    return false;
  }
  return isLoopbackIp(ip) || isTailscaleIp(ip);
}

export function isAllowedBindAddress(ip: string): boolean {
  if (typeof ip !== "string" || ip.length === 0) {
    return false;
  }
  return isLoopbackIp(ip) || isTailscaleIp(ip);
}

export function isInsideRoot(root: string, candidate: string): boolean {
  if (
    !root ||
    !candidate ||
    root.includes("\0") ||
    candidate.includes("\0") ||
    !path.isAbsolute(root) ||
    !path.isAbsolute(candidate)
  ) {
    return false;
  }
  const normalizedRoot = path.resolve(root);
  const normalizedCandidate = path.resolve(candidate);
  const rel = path.relative(normalizedRoot, normalizedCandidate);
  if (rel === "") {
    return true;
  }
  return (
    rel !== ".." &&
    !rel.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(rel)
  );
}

const MAX_SYMLINK_HOPS = 40;

function relativeToAllowedRoots(
  realRoot: string,
  lexicalRoot: string,
  target: string,
): string | null {
  if (isInsideRoot(realRoot, target)) {
    return path.relative(realRoot, target);
  }
  if (isInsideRoot(lexicalRoot, target)) {
    return path.relative(lexicalRoot, target);
  }
  return null;
}

export async function resolveJailedPath(
  root: string,
  requested: string | undefined,
): Promise<string> {
  if (!root || root.includes("\0")) {
    throw new SecurityError("Invalid root path", "path_forbidden", 403);
  }

  let realRoot: string;
  try {
    realRoot = await fs.realpath(root);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") {
      throw new SecurityError("Not found", "not_found", 404);
    }
    throw err;
  }

  if (requested === undefined || requested === "") {
    return realRoot;
  }

  if (requested.includes("\0")) {
    throw new SecurityError("Path contains NUL byte", "path_forbidden", 403);
  }

  const lexicalRoot = path.resolve(root);
  const candidate = path.isAbsolute(requested)
    ? path.resolve(requested)
    : path.resolve(realRoot, requested);

  const initialRel = relativeToAllowedRoots(realRoot, lexicalRoot, candidate);
  if (initialRel === null) {
    throw new SecurityError("Path is outside allowed root", "path_forbidden", 403);
  }

  const normalizedCandidate =
    initialRel === "" ? realRoot : path.join(realRoot, initialRel);

  try {
    const realCandidate = await fs.realpath(normalizedCandidate);
    if (!isInsideRoot(realRoot, realCandidate)) {
      throw new SecurityError("Path is outside allowed root", "path_forbidden", 403);
    }
    return realCandidate;
  } catch (err) {
    if (err instanceof SecurityError) {
      throw err;
    }
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ELOOP") {
      throw new SecurityError("Path symlink loop detected", "path_forbidden", 403);
    }
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      throw err;
    }
  }

  // Missing leaf or intermediate path: verify every existing prefix & symlink
  // stays inside realRoot before reporting 404, so we never leak existence
  // outside the jail.
  const segments = initialRel === "" ? [] : initialRel.split(path.sep);
  let current = realRoot;
  let hops = 0;

  while (segments.length > 0) {
    const seg = segments.shift()!;
    const next = path.join(current, seg);

    let stat;
    try {
      stat = await fs.lstat(next);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        throw new SecurityError("Not found", "not_found", 404);
      }
      throw err;
    }

    if (stat.isSymbolicLink()) {
      hops += 1;
      if (hops > MAX_SYMLINK_HOPS) {
        throw new SecurityError("Too many symbolic links", "path_forbidden", 403);
      }
      const linkTarget = await fs.readlink(next);
      const resolvedTarget = path.resolve(current, linkTarget);
      const targetRel = relativeToAllowedRoots(realRoot, lexicalRoot, resolvedTarget);
      if (targetRel === null) {
        throw new SecurityError("Path is outside allowed root", "path_forbidden", 403);
      }
      const targetSegments = targetRel === "" ? [] : targetRel.split(path.sep);
      segments.unshift(...targetSegments);
      current = realRoot;
    } else {
      current = next;
    }
  }

  throw new SecurityError("Not found", "not_found", 404);
}

// Reject ASCII C0 controls (0x00-0x1F), DEL (0x7F), and C1 controls (0x80-0x9F).
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;

export function sanitizeFilename(name: string): string {
  if (typeof name !== "string" || name.length === 0) {
    throw new SecurityError("Filename cannot be empty", "invalid_filename", 400);
  }
  if (name === "." || name === "..") {
    throw new SecurityError("Invalid filename", "invalid_filename", 400);
  }
  if (name.includes("/") || name.includes("\\")) {
    throw new SecurityError(
      "Filename must not contain path separators",
      "invalid_filename",
      400,
    );
  }
  if (CONTROL_CHAR_RE.test(name)) {
    throw new SecurityError(
      "Filename contains control characters",
      "invalid_filename",
      400,
    );
  }
  if (Buffer.byteLength(name, "utf8") > 255) {
    throw new SecurityError(
      "Filename exceeds 255 UTF-8 bytes",
      "invalid_filename",
      400,
    );
  }
  return name;
}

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
  return value.trim().toLowerCase().replace(/[\s_]+/g, "-");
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

interface MatchedCandidate {
  node: Record<string, unknown>;
  isHost: boolean;
  online: boolean;
}

export function parseTailscaleStatus(raw: unknown): FleetDevice[] {
  const status = unwrapStatusObject(raw);
  if (status === null) {
    return FLEET_DEVICE_SPECS.map(createPlaceholderDevice);
  }

  const backendRunning = status.BackendState === "Running";
  const matched = new Map<DeviceId, MatchedCandidate>();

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
      if (peerNode !== null) {
        consider(peerNode, false);
      }
    }
  }

  return FLEET_DEVICE_SPECS.map((spec) => {
    const match = matched.get(spec.id);
    if (!match) {
      return createPlaceholderDevice(spec);
    }
    const dnsName =
      typeof match.node.DNSName === "string"
        ? stripTrailingDots(match.node.DNSName)
        : "";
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
