import { normalizeIp } from "../security/ip.ts";
import { parseTailscaleJson, tailscale } from "../tailscale/cli.ts";

/** Who is behind a Tailscale address. Only the coordination server and WireGuard vouch for it, never the device. */
export interface NodeIdentity {
  /** Stays the same for the life of a machine in its tailnet. */
  id: string;
  /** The public key that its connection is encrypted with. A new sign-in gives it a new one. */
  key: string;
  /** Domain of the tailnet that the machine belongs to. Tailscale assigns it. */
  domain: string;
  user: string;
  /** A tagged machine belongs to no user. */
  tagged: boolean;
  /** Shared from another tailnet. */
  shared: boolean;
  expired: boolean;
  /** For people to read. These decide nothing: a device can choose its own name and system. */
  name: string;
  os: string;
  login: string;
}

/** The machine that Fleet runs on, as far as trust depends on it. */
export interface HostIdentity {
  id: string;
  key: string;
  /** Null for a tagged host, which has no owner. */
  user: string | null;
  domain: string;
  /** Survives a new name of the tailnet, unlike the domain. */
  tailnet: string;
}

/** Everything after the first label, as in "name.tailnet.ts.net.". */
export const domainOf = (dnsName: unknown): string =>
  typeof dnsName === "string" ? (/^[^.]+\.(.+?)\.*$/.exec(dnsName)?.[1]?.toLowerCase() ?? "") : "";

/** Names come from other machines, so nothing in them may reach a log or a page unchecked. */
export const cleanText = (text: unknown, fallback = ""): string =>
  (typeof text === "string"
    ? text
        .replace(/[\p{C}\p{Z}]+/gu, " ")
        .trim()
        .slice(0, 64)
    : "") || fallback;

const record = (value: unknown) => (value ?? {}) as Record<string, unknown>;
const isNumber = (value: unknown) => /^\d+$/.test(String(value));

/** Reads `tailscale whois --json`. Anything unusual means that nobody is identified. */
export function parseWhois(text: string, ip: string): NodeIdentity | null {
  let answer: Record<string, unknown>;
  try {
    answer = record(parseTailscaleJson(text));
  } catch {
    return null;
  }
  const node = record(answer.Node);
  const profile = record(answer.UserProfile);
  const { StableID: id, Key: key, User: user, Name: name } = node;
  const domain = domainOf(name);
  if (
    typeof id !== "string" ||
    !/^[\w-]+$/.test(id) ||
    typeof key !== "string" ||
    !/^nodekey:[0-9a-f]{64}$/.test(key)
  ) {
    return null;
  }
  if (!isNumber(user) || !domain) return null;
  // A subnet router answers for addresses that are not its own.
  const addresses = (Array.isArray(node.Addresses) ? node.Addresses : []).map((entry) =>
    normalizeIp(String(entry).replace(/\/(32|128)$/, "")),
  );
  if (!addresses.includes(normalizeIp(ip))) return null;
  const tagged = Array.isArray(node.Tags) && node.Tags.length > 0;
  // Both have to name the same owner.
  if (!tagged && String(profile.ID) !== String(user)) return null;
  return {
    id,
    key,
    domain,
    user: String(user),
    tagged,
    shared: !!node.Sharer && String(node.Sharer) !== "0",
    expired: node.Expired === true,
    name: cleanText(String(name).split(".")[0], "Unnamed device"),
    os: cleanText(record(node.Hostinfo).OS),
    login: tagged ? "" : cleanText(profile.LoginName),
  };
}

/** Prints what Tailscale knows about an address, or fails. */
export type WhoisCommand = (ip: string) => Promise<string>;

const askTailscale: WhoisCommand = async (ip) => {
  const { code, stdout } = await tailscale(["whois", "--json", ip], 3000);
  if (code !== 0) throw new Error("Tailscale does not know this address");
  return stdout;
};

/** Only keeps a page with many files, or a flood of requests, from starting as many programs. */
const MAX_AGE_MS = 250;

/** Asks Tailscale who an address belongs to. */
export class WhoIs {
  readonly #ask: WhoisCommand;
  readonly #answers = new Map<string, { at: number; identity: Promise<NodeIdentity | null> }>();

  constructor(ask: WhoisCommand = askTailscale) {
    this.#ask = ask;
  }

  /** Null when Tailscale cannot tell for sure, for whatever reason. */
  find(ip: string): Promise<NodeIdentity | null> {
    const now = performance.now();
    // Counted from the question: the address may have changed hands since then.
    for (const [address, { at }] of this.#answers) {
      if (now - at > MAX_AGE_MS) this.#answers.delete(address);
    }
    const known = this.#answers.get(ip);
    if (known) return known.identity;
    const identity = this.#ask(ip).then(
      (text) => parseWhois(text, ip),
      () => null,
    );
    this.#answers.set(ip, { at: now, identity });
    return identity;
  }
}
