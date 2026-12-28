import { tailscale } from "./cli.ts";

export interface ServeRoute {
  /** Public HTTPS address, without a trailing slash. */
  url: string;
  path: string;
  /** Local port behind the route, null for files, text or another machine. */
  port: number | null;
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};

function localPort(proxy: unknown): number | null {
  if (typeof proxy !== "string") return null;
  const match = /^(?:[a-z+]+:\/\/)?(?:(?:localhost|127\.0\.0\.1|\[::1\]):)?(\d{1,5})(?:\/.*)?$/i.exec(proxy);
  return match ? Number(match[1]) : null;
}

/** Reads the HTTPS routes in `tailscale serve status --json`. */
export function parseServeStatus(raw: unknown): ServeRoute[] {
  const status = record(raw);
  // Routes of a `tailscale serve` that runs in a terminal are listed apart.
  const parts = [status, ...Object.values(record(status.Foreground)).map(record)];
  return parts.flatMap((part) =>
    Object.entries(record(part.Web)).flatMap(([address, web]) => {
      const match = /^([a-z0-9.-]+):(\d{1,5})$/i.exec(address);
      if (!match || record(record(part.TCP)[match[2]!]).HTTPS !== true) return [];
      const origin = `https://${match[1]}${match[2] === "443" ? "" : `:${match[2]}`}`;
      return Object.entries(record(record(web).Handlers)).map(([path, handler]) => ({
        url: path === "/" ? origin : origin + encodeURI(path),
        path,
        port: localPort(record(handler).Proxy),
      }));
    }),
  );
}

export async function serveRoutes(): Promise<ServeRoute[]> {
  try {
    const { stdout } = await tailscale(["serve", "status", "--json"], 5000);
    return parseServeStatus(JSON.parse(stdout));
  } catch {
    return []; // Tailscale is missing, stopped or has no routes.
  }
}
