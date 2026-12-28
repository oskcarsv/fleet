import { networkInterfaces } from "node:os";

/** How many addresses are kept for one device. */
const MAX_KNOWN = 4;

export function normalizeMac(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const parts = raw.trim().toLowerCase().split(/[:-]/);
  // arp prints "a:b:c" without leading zeros.
  if (parts.length !== 6 || !parts.every((part) => /^[0-9a-f]{1,2}$/.test(part))) return null;
  const mac = parts.map((part) => part.padStart(2, "0")).join(":");
  const first = parseInt(mac.slice(0, 2), 16);
  return first & 1 || mac === "00:00:00:00:00:00" ? null : mac; // Not one device.
}

/** Made up by software, such as the private Wi-Fi addresses that change over time. */
const isTemporary = (mac: string) => (parseInt(mac.slice(0, 2), 16) & 2) !== 0;

/** Adds a seen address. Only temporary ones ever make room for it, the oldest first. */
export function addMac(known: string[], mac: string): string[] {
  if (known.includes(mac)) return known;
  const next = [mac, ...known];
  while (next.length > MAX_KNOWN) {
    const oldest = next.findLastIndex(isTemporary);
    if (oldest === -1) return known;
    next.splice(oldest, 1);
  }
  return next;
}

/** Addresses of the interfaces this Mac is using, for waking it from elsewhere. */
export function ownMacs(interfaces = networkInterfaces()): string[] {
  const found = Object.entries(interfaces).flatMap(([name, entries]) =>
    /^en\d+$/.test(name)
      ? (entries ?? []).filter((e) => !e.internal && e.family === "IPv4").map((e) => normalizeMac(e.mac))
      : [],
  );
  return [...new Set(found.filter((mac) => mac !== null))];
}
