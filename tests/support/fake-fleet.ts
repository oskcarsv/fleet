import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import type { FleetDevice, ServerEvent, TerminalClientMessage, TmuxSession } from "../../shared/types.ts";
import { FakeMac } from "./fake-mac.ts";

const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

const device = (id: FleetDevice["id"], name: string, more: Partial<FleetDevice> = {}): FleetDevice => ({
  id,
  name,
  dnsName: `${id}.example.ts.net`,
  tailscaleIp: "100.64.0.1",
  os: "iOS",
  online: true,
  isHost: false,
  lastSeen: null,
  latencyMs: null,
  supportsVnc: false,
  supportsTerminal: false,
  supportsTelemetry: false,
  ...more,
});
const mac = { os: "macOS", supportsVnc: true, supportsTerminal: true, supportsTelemetry: true } as const;

/** Serves a built client with made-up data. It touches nothing on this computer. */
export async function serveFakeFleet(
  client: string,
  events: ServerEvent[] = [],
  options: {
    appIcon?: (bundleId: string) => Promise<Buffer>;
    /** Answers by path, besides the usual ones. An error becomes one of the server. */
    answers?: Record<string, (body: string) => unknown>;
  } = {},
) {
  const screen = new FakeMac();
  const sessions: TmuxSession[] = [
    { name: "build", windows: 2, attached: false, createdAt: "2026-01-01T00:00:00Z" },
    { name: "has space", windows: 1, attached: true, createdAt: "2026-01-01T00:00:00Z" },
  ];
  /** Paths that the page asked for, with the body if there was one. */
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    const path = req.url!.split("?")[0]!;
    if (fleet.refused) {
      if (path === "/") return void res.setHeader("Content-Type", "text/html").end(fleet.refused);
      res.writeHead(403).end(JSON.stringify({ error: "Refused", code: "approval_required" }));
      return;
    }
    if (path.startsWith("/api/")) {
      let body = "";
      for await (const chunk of req) body += chunk;
      requests.push(req.url! + (body && " " + body));
      if (path.startsWith("/api/app-icon/")) {
        const icon = await options.appIcon?.(path.split("/").at(-1)!).catch(() => null);
        if (icon) res.setHeader("Content-Type", "image/png").end(icon);
        else res.writeHead(404).end();
        return;
      }
      if (path === "/api/tmux/kill") sessions.shift();
      const answers: Record<string, unknown> = {
        "/api/tmux": sessions,
        "/api/services": [],
        "/api/apps": [],
        "/api/files": { deviceId: "mac-mini", root: "/", path: "/", parent: null, entries: [] },
      };
      const answer = (await options.answers?.[path]?.(body)) ?? answers[path] ?? { ok: true };
      if (answer instanceof Error) res.statusCode = 400;
      res
        .setHeader("Content-Type", "application/json")
        .end(JSON.stringify(answer instanceof Error ? { error: answer.message, code: "error" } : answer));
      return;
    }
    try {
      const data = await readFile(join(client, path === "/" ? "index.html" : path));
      if (path === "/sw.js") throw new Error("Tests run without the offline shell");
      res.setHeader("Content-Type", types[extname(path)] ?? (path === "/" ? "text/html" : "image/svg+xml"));
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  const viewers = new Set<WebSocket>();
  /** What was typed into terminals, one text for each message. */
  const typed: string[] = [];
  const sockets = new WebSocketServer({
    server,
    verifyClient: ({ req }, accept) => {
      const wait = req.url!.startsWith("/ws/terminal") ? fleet.terminalReady : undefined;
      void Promise.resolve(wait).then(() => accept(true));
    },
  });
  sockets.on("connection", (socket: WebSocket, req) => {
    requests.push(req.url!);
    if (req.url!.startsWith("/ws/vnc")) screen.accept(socket);
    if (req.url!.startsWith("/ws/terminal")) {
      fleet.terminal = socket;
      socket.on("message", (data) => {
        const message = JSON.parse(String(data)) as TerminalClientMessage;
        if (message.type === "input") typed.push(message.data);
      });
    }
    if (req.url!.startsWith("/ws/events")) {
      viewers.add(socket);
      const devices = [
        device("mac-mini", "Mac mini", { ...mac, isHost: true }),
        device("macbook-air", "MacBook Air", mac),
        device("ipad-air", "iPad Air", { online: false }),
        device("iphone", "iPhone 17 Pro"),
      ];
      for (const event of [{ type: "devices", devices } satisfies ServerEvent, ...events])
        socket.send(JSON.stringify(event));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const fleet = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    screen,
    requests,
    typed,
    /** The newest terminal. */
    terminal: undefined as WebSocket | undefined,
    /** Holds back new terminals while it waits. */
    terminalReady: undefined as Promise<void> | undefined,
    /** Set to a page, it is all that anyone gets, as for a device without approval. */
    refused: "",
    /** Ends the connections of the open pages. */
    drop() {
      for (const socket of viewers) socket.terminate();
    },
    /** How many pages are connected. */
    get watching() {
      return [...viewers].filter((socket) => socket.readyState === socket.OPEN).length;
    },
    /** Sends an event to the open pages. */
    push(event: ServerEvent) {
      for (const socket of viewers) if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
    },
    async close() {
      for (const socket of sockets.clients) socket.terminate();
      server.close();
      server.closeAllConnections();
    },
  };
  return fleet;
}
