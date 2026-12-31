import type { IncomingMessage } from "node:http";
import { HttpError } from "../lib/errors.ts";
import { isAllowedClientIp, isLoopbackIp, isTailscaleIp, normalizeIp } from "../security/ip.ts";
import type { Network } from "../tailscale/network.ts";
import type { Client, Trust } from "../trust/trust.ts";
import { parseUrl } from "./request.ts";

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value.join(",") : value;
}

const PROXY_HEADER = /^(forwarded|via|x-real-ip|x-forwarded-.+|tailscale-.+)$/;

/**
 * The address that a request really comes from. Only `tailscale serve`, which connects from this
 * Mac and sets the header itself, may speak for another address. For anyone else such headers
 * are only words, and so are those that name a user.
 */
export function clientAddress(req: IncomingMessage): string {
  const peer = req.socket.remoteAddress;
  if (!peer || !isAllowedClientIp(peer)) {
    throw new HttpError("Client address is not allowed", "ip_forbidden");
  }
  if (header(req, "tailscale-funnel-request") !== undefined) {
    throw new HttpError("Funnel is not allowed", "funnel_forbidden");
  }
  if (!isLoopbackIp(peer)) return normalizeIp(peer);
  const forwarded = header(req, "x-forwarded-for");
  // Serve names exactly one address. Without one, a proxy must not pass for this Mac.
  if (forwarded === undefined && !Object.keys(req.headers).some((name) => PROXY_HEADER.test(name))) {
    return normalizeIp(peer);
  }
  if (forwarded === undefined || !isTailscaleIp(forwarded)) {
    throw new HttpError("Client address is not allowed", "ip_forbidden");
  }
  return normalizeIp(forwarded);
}

/**
 * Checks where a request comes from and returns the trusted device behind it.
 *
 * Fleet has no login, so besides the device it must stop websites open in a
 * browser on a trusted device from reaching it: the Host check defeats DNS
 * rebinding, the Origin check defeats cross-site WebSockets and form posts.
 */
export async function authorize(
  req: IncomingMessage,
  network: Network,
  trust: Trust,
  kind: "http" | "websocket",
): Promise<Client> {
  const client = clientAddress(req);
  const host = header(req, "host")?.toLowerCase() ?? "";
  if (!isKnownHost(host, isLoopbackIp(client) ? null : network)) {
    throw new HttpError("Unknown host name", "host_forbidden");
  }

  // `tailscale serve` tells which scheme the browser used. A page loaded over
  // plain HTTP can be altered on the way, so it does not count as Fleet's own.
  const scheme = isLoopbackIp(req.socket.remoteAddress ?? "") ? header(req, "x-forwarded-proto") : undefined;
  const readOnly = kind === "http" && (req.method === "GET" || req.method === "HEAD");
  const origin = header(req, "origin");
  if (origin !== undefined || !readOnly) {
    // Missing or opaque ("null") origins cannot be parsed and fail here too.
    const page = URL.parse(origin ?? "");
    if (page?.host !== withoutDefaultPort(host, origin) || (scheme && page.protocol !== `${scheme}:`)) {
      throw new HttpError("Cross-origin request blocked", "origin_forbidden");
    }
  }
  const site = header(req, "sec-fetch-site");
  if (parseUrl(req).pathname.startsWith("/api/") && (site === "cross-site" || site === "same-site")) {
    throw new HttpError("Cross-origin request blocked", "origin_forbidden");
  }
  return trust.admit(client);
}

function withoutDefaultPort(host: string, origin: string | undefined): string {
  return host.replace(origin?.startsWith("https:") ? /:443$/ : /:80$/, "");
}

/** network: null for a request from this Mac itself, which can only mean this Mac. */
function isKnownHost(host: string, network: Network | null): boolean {
  // Taken as it is: a URL parser would find "localhost" in "user@localhost" as well.
  const name = /^(?:\[([0-9a-f:.]+)\]|([a-z0-9.-]+))(?::\d{1,5})?$/.exec(host)?.slice(1).join("");
  if (!name) return false;
  if (name === "localhost" || name === "127.0.0.1" || name === "::1") return true;
  if (!network) return false;
  if (network.selfIps.some((ip) => normalizeIp(ip) === name)) return true;
  const dns = network.selfDnsName?.toLowerCase();
  return dns !== undefined && (name === dns || name === dns.split(".")[0]);
}
