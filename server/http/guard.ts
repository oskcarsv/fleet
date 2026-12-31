import type { IncomingMessage } from "node:http";
import { HttpError } from "../lib/errors.ts";
import { isAllowedClientIp, isLoopbackIp, normalizeIp } from "../security/ip.ts";
import type { Network } from "../tailscale/network.ts";
import { parseUrl } from "./request.ts";

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value.join(",") : value;
}

/**
 * Checks where a request comes from and returns the client IP.
 *
 * Fleet has no login, so besides the address it must stop websites open in a
 * browser on a trusted device from reaching it: the Host check defeats DNS
 * rebinding, the Origin check defeats cross-site WebSockets and form posts.
 */
export async function authorize(
  req: IncomingMessage,
  network: Network,
  kind: "http" | "websocket",
): Promise<string> {
  const peer = req.socket.remoteAddress;
  if (!peer || !isAllowedClientIp(peer)) {
    throw new HttpError("Client address is not allowed", "ip_forbidden");
  }
  if (header(req, "tailscale-funnel-request") !== undefined) {
    throw new HttpError("Funnel is not allowed", "funnel_forbidden");
  }

  let client = normalizeIp(peer);
  // Only the local `tailscale serve` proxy may speak for another address.
  const forwarded = header(req, "x-forwarded-for");
  if (forwarded && isLoopbackIp(peer)) {
    const chain = forwarded.split(",").map((ip) => ip.trim());
    if (!chain.every((ip) => isAllowedClientIp(ip))) {
      throw new HttpError("Client address is not allowed", "ip_forbidden");
    }
    client = normalizeIp(chain.at(-1) ?? peer);
  }
  if (!(await network.admits(client))) {
    throw new HttpError("This device is not part of the fleet", "ip_forbidden");
  }

  const host = header(req, "host")?.toLowerCase() ?? "";
  if (!isKnownHost(host, network)) {
    throw new HttpError("Unknown host name", "host_forbidden");
  }

  // `tailscale serve` tells which scheme the browser used. A page loaded over
  // plain HTTP can be altered on the way, so it does not count as Fleet's own.
  const scheme = isLoopbackIp(peer) ? header(req, "x-forwarded-proto") : undefined;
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
  return client;
}

function withoutDefaultPort(host: string, origin: string | undefined): string {
  return host.replace(origin?.startsWith("https:") ? /:443$/ : /:80$/, "");
}

function isKnownHost(host: string, network: Network): boolean {
  // Taken as it is: a URL parser would find "localhost" in "user@localhost" as well.
  const name = /^(?:\[([0-9a-f:.]+)\]|([a-z0-9.-]+))(?::\d{1,5})?$/.exec(host)?.slice(1).join("");
  if (!name) return false;
  if (name === "localhost" || name === "127.0.0.1" || name === "::1") return true;
  if (network.selfIps.some((ip) => normalizeIp(ip) === name)) return true;
  const dns = network.selfDnsName?.toLowerCase();
  return dns !== undefined && (name === dns || name === dns.split(".")[0]);
}
