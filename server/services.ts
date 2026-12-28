import { basename } from "node:path";
import { homedir } from "node:os";
import type { LocalService } from "../shared/types.ts";
import { run, workingDirectories } from "./exec.ts";
import { tailscale } from "./network.ts";

const FIRST_PORT = 3000;
const LAST_PORT = 9999;
const CACHE_MS = 3000;

export interface ServeRoute {
  /** Public HTTPS address, without a trailing slash. */
  url: string;
  path: string;
  /** Local port behind the route, null for files, text or another machine. */
  port: number | null;
}

export interface Listener {
  pid: number;
  port: number;
  process: string;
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

/** Reads `lsof -Fpcn` output; a port held on several addresses counts once. */
export function parseListeners(output: string): Listener[] {
  const found = new Map<string, Listener>();
  let pid = 0;
  let name = "";
  for (const line of output.split("\n")) {
    const value = line.slice(1);
    if (line[0] === "p") pid = Number(value);
    else if (line[0] === "c") name = value;
    else if (line[0] === "n") {
      const port = Number(/:(\d+)$/.exec(value)?.[1]);
      if (port) found.set(`${pid}:${port}`, { pid, port, process: name });
    }
  }
  return [...found.values()];
}

/** Parts of macOS, such as the AirPlay receiver on ports 5000 and 7000. */
export function isSystemProgram(path: string): boolean {
  return /^\/(System|usr\/libexec|usr\/sbin|sbin|Library\/Apple)\//.test(path);
}

async function listeners(): Promise<Listener[]> {
  // lsof exits with 1 when nothing matches. "+c 0" keeps names complete.
  const result = await run("/usr/sbin/lsof", ["+c", "0", "-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"])
    .catch(() => null);
  const all = parseListeners(result?.stdout ?? "");
  if (all.length === 0) return [];
  const ps = await run("/bin/ps", ["-o", "pid=,comm=", "-p", [...new Set(all.map((l) => l.pid))].join(",")])
    .catch(() => null);
  const programs = new Map(
    (ps?.stdout ?? "").split("\n").flatMap((line) => {
      const match = /^\s*(\d+)\s+(.+)$/.exec(line);
      return match ? [[Number(match[1]), match[2]!] as const] : [];
    }),
  );
  return all.filter((l) => !isSystemProgram(programs.get(l.pid) ?? ""));
}

/** Served routes first, then the other development ports, each by port. */
export function mergeServices(
  routes: ServeRoute[],
  open: Listener[],
  projects: Map<number, string> = new Map(),
): LocalService[] {
  const describe = (listener: Listener | undefined, port: number | null) => ({
    name: (listener && (projects.get(listener.pid) ?? (listener.process === "t3" ? "T3 Code" : listener.process))) ?? (port ? `Port ${port}` : "Served files"),
    process: listener?.process ?? null,
    port,
    localUrl: listener ? `http://localhost:${port}` : null,
  });
  const served = routes.map((route) => ({
    id: route.url,
    ...describe(open.find((l) => l.port === route.port), route.port),
    url: route.url,
  }));
  const ports = new Map(open.map((l) => [l.port, l]));
  const local = [...ports.values()]
    .filter((l) => l.port >= FIRST_PORT && l.port <= LAST_PORT && !routes.some((r) => r.port === l.port))
    .map((l) => ({ id: `port-${l.port}`, ...describe(l, l.port), url: null }));
  const byPort = (a: LocalService, b: LocalService) => (a.port ?? 0) - (b.port ?? 0);
  return [...served.sort(byPort), ...local.sort(byPort)];
}

async function collect(): Promise<LocalService[]> {
  const [routes, all] = await Promise.all([serveRoutes(), listeners()]);
  const open = all.filter(
    (l) => (l.port >= FIRST_PORT && l.port <= LAST_PORT) || routes.some((r) => r.port === l.port),
  );
  const projects = new Map<number, string>();
  for (const [pid, folder] of await workingDirectories([...new Set(open.map((l) => l.pid))])) {
    if (folder.startsWith(`${homedir()}/`)) projects.set(pid, basename(folder));
  }
  return mergeServices(routes, open, projects);
}

let latest: { at: number; result: Promise<LocalService[]> } | null = null;

/** Several devices may ask at once, so they share one short-lived scan. */
export function listServices(): Promise<LocalService[]> {
  if (!latest || Date.now() - latest.at > CACHE_MS) latest = { at: Date.now(), result: collect() };
  return latest.result;
}
