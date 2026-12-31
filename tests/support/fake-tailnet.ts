/** A machine in the made-up tailnet. The owner of the host is user 1. */
export interface Machine {
  id: string;
  /** One hexadecimal digit, repeated. */
  key: string;
  dnsName: string;
  ips: string[];
  user: number | string;
  login: string;
  tags?: string[];
  sharer?: number;
  expired?: boolean;
  /** What the machine says about itself. */
  hostName: string;
  os: string;
}

export const DOMAIN = "tailnet.ts.net";

export function machine(name: string, last: number, more: Partial<Machine> = {}): Machine {
  return {
    id: `n${last}`,
    key: (last % 16).toString(16),
    dnsName: `${name}.${DOMAIN}.`,
    ips: [`100.64.0.${last}`, `fd7a:115c:a1e0::${last}`],
    user: 1,
    login: "owner@example.com",
    hostName: name,
    os: "iOS",
    ...more,
  };
}

const nodeKey = ({ key }: Machine) => "nodekey:" + key.repeat(64);
/** Users above 2^53 are written as text here and have to be numbers in the JSON. */
const json = (value: unknown) => JSON.stringify(value).replace(/"#(\d+)"/g, "$1");
const number = (user: number | string) => (typeof user === "string" ? "#" + user : user);

/** Answers like Tailscale, for machines that a test adds and changes. */
export class Tailnet {
  self = machine("mac-mini", 1, { os: "macOS" });
  peers: Machine[] = [];
  /** Of the whole tailnet. */
  id = "T1";
  /** Makes `tailscale whois` fail. */
  broken: false | "error" | "garbage" = false;
  /** `tailscale whois` answers after this. */
  wait: Promise<unknown> | undefined;
  /** Makes `tailscale status` fail. */
  statusBroken = false;
  asked = 0;

  status(): string {
    const node = (m: Machine) => ({
      ...{ ID: m.id, PublicKey: nodeKey(m), HostName: m.hostName, DNSName: m.dnsName, OS: m.os },
      ...{ UserID: number(m.user), Tags: m.tags, TailscaleIPs: m.ips, Online: true },
    });
    return json({
      BackendState: "Running",
      CurrentTailnet: { StableID: this.id, MagicDNSSuffix: DOMAIN },
      Self: node(this.self),
      Peer: Object.fromEntries(this.peers.map((m, i) => [`k${i}`, node(m)])),
    });
  }

  whois = async (ip: string): Promise<string> => {
    this.asked++;
    await this.wait;
    if (this.broken === "error") throw new Error("No answer");
    if (this.broken === "garbage") return "{}";
    const found = [this.self, ...this.peers].find((m) => m.ips.includes(ip));
    if (!found) throw new Error("peer not found");
    return json({
      Node: {
        ...{ StableID: found.id, Key: nodeKey(found), Name: found.dnsName, User: number(found.user) },
        Addresses: found.ips.map((a) => a + (a.includes(":") ? "/128" : "/32")),
        ...{ Tags: found.tags, Sharer: found.sharer, Expired: found.expired },
        Hostinfo: { OS: found.os, Hostname: found.hostName },
        ComputedName: found.hostName,
      },
      UserProfile: { ID: number(found.user), LoginName: found.login },
    });
  };
}

/** The server's view of the tailnet. Reads the configuration, so set the environment first. */
export async function fakeNetwork(tailnet: Tailnet) {
  const { Network } = await import("../../server/tailscale/network.ts");
  const { parseTailscaleJson } = await import("../../server/tailscale/cli.ts");
  return new (class extends Network {
    override async status() {
      return tailnet.statusBroken ? null : parseTailscaleJson(tailnet.status());
    }
  })();
}
