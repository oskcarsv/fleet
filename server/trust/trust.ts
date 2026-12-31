import { randomInt, timingSafeEqual } from "node:crypto";
import type { PendingDevice, TrustMode, TrustState } from "../../shared/types.ts";
import { HttpError } from "../lib/errors.ts";
import { RateLimit } from "../lib/rate-limit.ts";
import { isLoopbackIp, normalizeIp } from "../security/ip.ts";
import type { Network } from "../tailscale/network.ts";
import type { HostIdentity, NodeIdentity, WhoIs } from "./identity.ts";
import { Sessions } from "./sessions.ts";
import type { Approval, TrustStore } from "./store.ts";

/** Without characters that look alike. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 6;
const CODE_MS = 10 * 60_000;
/** Wrong codes before a request needs a new one. */
const MAX_WRONG = 5;
const DENIED_MS = 60 * 60_000;
const MAX_PENDING = 20;
/** So that one person with many machines cannot keep others from asking. */
const MAX_PENDING_PER_USER = 5;

/** A device that may use Fleet. */
export interface Client {
  address: string;
  name: string;
  trust: "host" | "owner" | "approved";
  /** Null for the host itself without Tailscale. */
  node: NodeIdentity | null;
  /** Tells devices apart, whichever address they use. */
  key: string;
}

interface Request {
  node: NodeIdentity;
  address: string;
  firstSeen: string;
  code: string;
  expires: number;
  wrong: number;
}

/** Tailscale vouches for the device, but nobody has allowed it yet. */
export class ApprovalRequired extends HttpError {
  readonly node: NodeIdentity;
  readonly address: string;

  constructor(node: NodeIdentity, address: string) {
    super("This device is waiting for approval", "approval_required");
    this.node = node;
    this.address = address;
  }
}

const sameNode = (a: NodeIdentity, b: NodeIdentity) =>
  a.id === b.id && a.key === b.key && a.domain === b.domain;
const tailnetOf = (node: NodeIdentity, host: HostIdentity) =>
  node.domain === host.domain && !node.shared ? host.tailnet : node.domain;
/** Tailscale adds a number to a name that is taken. */
const baseName = (name: string) => name.toLowerCase().replace(/-\d+$/, "");
const describe = (node: NodeIdentity) => `"${node.name}" (${node.id})`;

/**
 * Decides which devices may use Fleet. A device is what Tailscale says about its address: a
 * machine and its key. Names, headers and anything else that a device says itself count for nothing.
 */
export class Trust {
  readonly sessions = new Sessions();
  /** Called when a list has changed. */
  onChange = () => {};
  readonly #network: Network;
  readonly #whois: WhoIs;
  readonly #store: TrustStore;
  readonly #now: () => number;
  /** Both by the ID of the machine, so that a new key gives no second place and no way around a refusal. */
  readonly #pending = new Map<string, Request>();
  readonly #denied = new Map<string, number>();
  readonly #unverified = new Map<string, number>();
  readonly #codes = new RateLimit(10, 60 * 60_000);
  readonly #attempts = new RateLimit(10, 60_000);

  constructor(network: Network, whois: WhoIs, store: TrustStore, now = () => Date.now()) {
    this.#network = network;
    this.#whois = whois;
    this.#store = store;
    this.#now = now;
  }

  /**
   * Returns the client behind an address, or throws. The address must be the one that the
   * connection came from.
   */
  async admit(address: string): Promise<Client> {
    const ip = normalizeIp(address);
    if (isLoopbackIp(ip)) return { address: ip, name: "This Mac", trust: "host", node: null, key: "host" };
    const node = await this.#whois.find(ip);
    if (!node) throw new HttpError("Tailscale could not identify this device", "identity_unknown", 503);
    if (node.expired) throw new HttpError("The Tailscale key of this device has expired", "key_expired");
    let trust = this.#trustIn(node);
    if (!trust) {
      await this.#network.refresh(); // The host may have signed in again itself.
      trust = this.#trustIn(node);
    }
    if (!trust) throw new ApprovalRequired(node, ip);
    return { address: ip, name: node.name, trust, node, key: node.id };
  }

  /**
   * Registers a connection, which `end` closes once the device is no longer trusted. Looks again,
   * as the trust may have ended since admit() answered.
   */
  open(client: Client, end: () => void): () => void {
    if (client.node && !this.#trustIn(client.node)) throw new ApprovalRequired(client.node, client.address);
    return this.sessions.add(client, end);
  }

  #trustIn(node: NodeIdentity): Client["trust"] | null {
    const host = this.#network.host;
    if (!host || node.expired) return null;
    if (node.id === host.id && node.key === host.key) return "host";
    const own = host.user !== null && node.user === host.user && node.domain === host.domain;
    if (this.#store.mode === "owner" && own && !node.tagged && !node.shared) return "owner";
    const approval = this.#approvalOf(node);
    return approval && approval.tailnet === tailnetOf(node, host) ? "approved" : null;
  }

  #approvalOf({ id, key }: Pick<NodeIdentity, "id" | "key">): Approval | undefined {
    const tailnet = this.#network.host?.tailnet;
    return this.#store.approvals.find((a) => a.id === id && a.key === key && a.host === tailnet);
  }

  /**
   * Puts a device on the list and returns its code, null when it may not ask now. Only for a page
   * that shows the code: other requests can come from any website that is open on the device.
   */
  ask({ node, address }: ApprovalRequired): string | null {
    this.#prune();
    const known = this.#pending.get(node.id);
    if (known?.node.key === node.key) {
      Object.assign(known, { node, address });
      return known.code;
    }
    if (this.#pending.delete(node.id)) this.onChange(); // The old key is gone, and its code with it.
    const owned = [...this.#pending.values()].filter(
      (r) => r.node.user === node.user && r.node.domain === node.domain,
    );
    if (
      this.#denied.has(node.id) ||
      owned.length >= MAX_PENDING_PER_USER ||
      this.#pending.size >= MAX_PENDING
    ) {
      return null;
    }
    try {
      this.#codes.take(node.id, this.#now());
    } catch {
      return null;
    }
    const code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    const now = this.#now();
    const firstSeen = new Date(now).toISOString();
    this.#pending.set(node.id, { node, address, firstSeen, code, expires: now + CODE_MS, wrong: 0 });
    console.log(`trust: ${describe(node)} at ${address} refused, waits for approval`);
    this.onChange();
    return code;
  }

  #prune(): boolean {
    const now = this.#now();
    const before = this.#pending.size;
    for (const [id, { expires }] of this.#pending) if (expires <= now) this.#pending.delete(id);
    for (const [id, until] of this.#denied) if (until <= now) this.#denied.delete(id);
    return this.#pending.size !== before;
  }

  /** Never contains a code: it has to come from the screen of the other device. */
  state(client: Client): TrustState {
    this.#prune();
    const { mode, approvals } = this.#store;
    const owned = this.#network.ownedNodes();
    const host = { id: this.#network.host?.id, name: this.#network.selfDnsName?.split(".")[0] ?? "" };
    const trusted = [host, ...owned, ...approvals];
    const pending = [...this.#pending.values()].map(({ node, address, firstSeen }): PendingDevice => {
      const newKey = approvals.some((a) => a.id === node.id && a.key !== node.key);
      const sameName = trusted.some((t) => t.id !== node.id && baseName(t.name) === baseName(node.name));
      const warning = newKey ? "key-changed" : sameName ? "same-name" : null;
      const { id, name, os, login, domain, tagged } = node;
      return { id, name, os, login, tailnet: domain, tagged, address, firstSeen, warning };
    });
    return {
      mode,
      thisDevice: client.node?.id ?? null,
      pending,
      approved: approvals.map(({ id, name, os, login, approvedAt, approvedBy, key }) => ({
        ...{ id, name, os, login, approvedAt, approvedBy },
        active: this.#approvalOf({ id, key }) !== undefined,
      })),
      owned: mode === "owner" ? owned : [],
    };
  }

  get pendingCount(): number {
    this.#prune();
    return this.#pending.size;
  }

  approve(by: Client, id: string, code: string): void {
    this.#attempts.take(by.key, this.#now());
    const request = this.#requestOf(id);
    const host = this.#network.host;
    if (!host || by.node?.id === id) throw new HttpError("Not allowed", "forbidden");
    const typed = Buffer.from(code.toUpperCase().replace(/[^0-9A-Z]/g, ""));
    const expected = Buffer.from(request.code);
    if (typed.length !== expected.length || !timingSafeEqual(typed, expected)) {
      if (++request.wrong >= MAX_WRONG) this.#pending.delete(id);
      console.log(`trust: wrong code for ${describe(request.node)} from ${by.address}`);
      this.onChange();
      throw new HttpError("This is not the code that the device shows", "wrong_code", 400);
    }
    const { node } = request;
    const approval: Approval = {
      ...{ id: node.id, key: node.key, name: node.name, os: node.os, login: node.login },
      ...{ tailnet: tailnetOf(node, host), host: host.tailnet },
      ...{ approvedAt: new Date(this.#now()).toISOString(), approvedBy: by.name },
    };
    this.#store.save(this.#store.mode, [...this.#store.approvals.filter((a) => a.id !== id), approval]);
    this.#pending.delete(id);
    this.#changed(`${describe(node)} approved by ${by.address}`);
  }

  deny(by: Client, id: string): void {
    const { node } = this.#requestOf(id);
    this.#pending.delete(id);
    this.#denied.set(id, this.#now() + DENIED_MS);
    this.#changed(`${describe(node)} denied by ${by.address}`);
  }

  revoke(by: Client, id: string): void {
    const approvals = this.#store.approvals.filter((a) => a.id !== id);
    const revoked = this.#store.approvals.find((a) => a.id === id);
    if (!revoked) throw new HttpError("This device is not approved", "not_found", 404);
    try {
      this.#store.withdraw(approvals);
    } finally {
      this.#changed(`"${revoked.name}" (${id}) revoked by ${by.address}`);
    }
  }

  /** The device that turns the strict mode on stays approved. Otherwise it would lock itself out. */
  setMode(by: Client, mode: TrustMode): void {
    const host = this.#network.host;
    let { approvals } = this.#store;
    if (mode === "approved-only" && by.trust === "owner" && by.node && host) {
      const { id, key, name, os, login } = by.node;
      const approvedAt = new Date(this.#now()).toISOString();
      const own = { id, key, name, os, login, tailnet: host.tailnet, host: host.tailnet, approvedAt };
      approvals = [...approvals.filter((a) => a.id !== id), { ...own, approvedBy: by.name }];
    }
    this.#store.save(mode, approvals);
    this.#changed(`mode set to ${mode} by ${by.address}`);
  }

  #requestOf(id: string): Request {
    this.#prune();
    const found = this.#pending.get(id);
    if (!found)
      throw new HttpError("This request has expired. The device shows a new code.", "not_found", 404);
    return found;
  }

  #changed(what: string): void {
    console.log(`trust: ${what}`);
    this.sessions.endWhere(({ node }) => node !== null && !this.#trustIn(node));
    this.onChange();
  }

  /**
   * Asks again about the devices with an open connection: one may have left the tailnet or got
   * a new key. A single failure of Tailscale does not end a connection, a second one does.
   */
  async recheck(): Promise<void> {
    if (this.#prune()) this.onChange();
    this.#store.retry();
    const addresses = new Set(this.sessions.clients.filter(({ node }) => node).map(({ address }) => address));
    for (const address of this.#unverified.keys()) {
      if (!addresses.has(address)) this.#unverified.delete(address);
    }
    await Promise.all(
      [...addresses].map(async (address) => {
        const now = await this.#whois.find(address);
        const failures = now ? 0 : (this.#unverified.get(address) ?? 0) + 1;
        this.#unverified.set(address, failures);
        if (failures === 1) return;
        const trusted = now && this.#trustIn(now) ? now : null;
        this.sessions.endWhere(
          (client) =>
            client.address === address && !!client.node && !(trusted && sameNode(client.node, trusted)),
        );
      }),
    );
  }
}
