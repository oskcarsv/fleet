import { BlockList, isIP } from "node:net";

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
  const groups = [...left, ...Array.from({ length: missing }, () => "0"), ...right];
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
