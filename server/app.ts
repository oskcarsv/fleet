import {
  STATUS_CODES,
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import type { ApiError, HealthResponse, PingResponse, PowerResponse } from "../shared/types.ts";
import { SecurityError } from "../shared/security.ts";
import { macPasteboard, type Pasteboard } from "./clipboard.ts";
import { config } from "./config.ts";
import { EventHub, publicMessage } from "./events.ts";
import { hostFolder, listFiles, receiveFile, sendFile } from "./files.ts";
import { authorize } from "./guard.ts";
import { Network } from "./network.ts";
import { parsePowerRequest, runPowerAction } from "./power.ts";
import { listServices } from "./services.ts";
import { sendStatic } from "./static.ts";
import { clampSize, listTmuxSessions, openTerminal, parseSessionName } from "./terminal.ts";
import { proxyVnc } from "./vnc.ts";

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; worker-src 'self'; " +
    "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
};
const HEARTBEAT_MS = 25_000;

export interface FleetApp {
  /** One server per bind address; all of them share the same state. */
  createServer(): Server;
  network: Network;
  start(): Promise<void>;
  stop(): void;
}

export function createApp(options: { pasteboard?: Pasteboard; clientDir?: string } = {}): FleetApp {
  const network = new Network();
  const hub = new EventHub(network, options.pasteboard ?? macPasteboard);
  const clientDir = options.clientDir ?? config.clientDir;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  const alive = new WeakSet<WebSocket>();
  let heartbeat: NodeJS.Timeout | undefined;

  async function api(req: IncomingMessage, res: ServerResponse, url: URL, client: string) {
    const query = url.searchParams;
    const [, , resource, id, action] = url.pathname.split("/");
    const route = `${req.method === "HEAD" ? "GET" : req.method} ${url.pathname}`;
    switch (route) {
      case "GET /api/health":
        return json(res, 200, {
          status: "ok",
          version: config.version,
          hostDevice: network.hostDevice.id,
          clientDevice: network.deviceForIp(client)?.id ?? null,
          uptimeSeconds: Math.floor(process.uptime()),
        } satisfies HealthResponse);
      case "GET /api/devices":
        return json(res, 200, await network.refresh());
      case "GET /api/agents":
        return json(res, 200, await hub.agents.sample());
      case "GET /api/t3":
        return json(res, 200, await hub.t3());
      case "GET /api/services":
        return json(res, 200, await listServices());
      case "GET /api/clipboard":
        return json(res, 200, hub.clipboard.state);
      case "GET /api/tmux":
        return json(res, 200, await listTmuxSessions(await network.mac(query.get("device"))));
      case "GET /api/files":
        return json(
          res, 200,
          await listFiles(await network.mac(query.get("device")), query.get("path") ?? undefined),
        );
      case "GET /api/files/content":
        return sendFile(
          req, res,
          await network.mac(query.get("device")),
          required(query, "path"),
          query.get("download") === "1",
        );
      case "POST /api/files/upload":
        return json(
          res, 201,
          await receiveFile(
            req,
            await network.mac(query.get("device")),
            required(query, "path"),
            required(query, "name"),
            query.get("overwrite") === "1",
          ),
        );
      case "POST /api/power": {
        const request = parsePowerRequest(await readJson(req));
        console.log(`power: ${request.action} on ${request.deviceId} requested by ${client}`);
        const message = await runPowerAction(request, network);
        return json(res, 200, { ok: true, message } satisfies PowerResponse);
      }
    }
    if (route === `GET /api/telemetry/${id}`) return json(res, 200, await hub.telemetry(id!));
    if (resource === "devices" && action === "ping" && route === `GET /api/devices/${id}/ping`) {
      const { id: deviceId } = await network.device(id);
      const latencyMs = await network.ping(deviceId);
      return json(res, 200, { deviceId, latencyMs } satisfies PingResponse);
    }
    throw new SecurityError("Not found", "not_found", 404);
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    try {
      const client = authorize(req, network, "http");
      const url = parseUrl(req);
      if (url.pathname.startsWith("/api/")) await api(req, res, url, client);
      else if (req.method === "GET" || req.method === "HEAD") {
        await sendStatic(req, res, clientDir, decodePath(url.pathname));
      } else throw new SecurityError("Method not allowed", "method_not_allowed", 405);
    } catch (error) {
      fail(req, res, error);
    }
  }

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => socket.destroy());
    try {
      const client = authorize(req, network, "websocket");
      const { pathname, searchParams: query } = parseUrl(req);
      let connect: (ws: WebSocket) => void;
      if (pathname === "/ws/events") {
        const source = network.deviceForIp(client)?.name ?? "Unknown device";
        connect = (ws) => hub.connect(ws, source);
      } else if (pathname === "/ws/terminal") {
        const device = await network.mac(query.get("device"));
        const session = parseSessionName(query.get("session"));
        const requested = query.get("folder");
        if (requested && !device.isHost) {
          throw new SecurityError("Folders open only on the host", "unsupported_device", 400);
        }
        const folder = requested ? await hostFolder(requested) : null;
        const cols = clampSize(query.get("cols"), 80);
        const rows = clampSize(query.get("rows"), 24);
        connect = (ws) => {
          try {
            openTerminal(ws, device, { session, folder, cols, rows });
          } catch (error) {
            // Browsers hide failed handshakes, so report this inside the socket.
            ws.send(JSON.stringify({ type: "error", message: publicMessage(error) }));
            ws.close();
          }
        };
      } else if (pathname === "/ws/vnc") {
        const device = await network.mac(query.get("device"));
        connect = (ws) => proxyVnc(ws, device);
      } else throw new SecurityError("Not found", "not_found", 404);

      wss.handleUpgrade(req, socket, head, (ws) => {
        alive.add(ws);
        ws.on("pong", () => alive.add(ws));
        ws.on("error", () => ws.terminate());
        connect(ws);
      });
    } catch (error) {
      const status = error instanceof SecurityError ? error.status : 500;
      if (status === 500) console.error("upgrade failed:", error);
      socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    }
  }

  return {
    network,
    createServer() {
      const server = createServer((req, res) => void handle(req, res));
      server.requestTimeout = 0; // Large uploads from a phone may take a while.
      server.headersTimeout = 30_000;
      server.on("upgrade", (req, socket, head) => void upgrade(req, socket, head));
      return server;
    },
    async start() {
      await network.refresh(true);
      hub.start();
      heartbeat = setInterval(() => {
        for (const ws of wss.clients) {
          if (!alive.delete(ws)) ws.terminate();
          else ws.ping();
        }
      }, HEARTBEAT_MS);
    },
    stop() {
      clearInterval(heartbeat);
      hub.stop();
      for (const ws of wss.clients) ws.terminate();
    },
  };
}

function parseUrl(req: IncomingMessage): URL {
  try {
    return new URL(`http://fleet${req.url}`);
  } catch {
    throw new SecurityError("Invalid URL", "invalid_url", 400);
  }
}

function decodePath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    throw new SecurityError("Invalid URL", "invalid_url", 400);
  }
}

function required(query: URLSearchParams, name: string): string {
  const value = query.get(name);
  if (!value) throw new SecurityError(`Missing "${name}"`, "missing_parameter", 400);
  return value;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function fail(req: IncomingMessage, res: ServerResponse, error: unknown): void {
  const code = (error as NodeJS.ErrnoException).code;
  const disconnected = code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ECONNRESET";
  const known = error instanceof SecurityError;
  if (!known && !disconnected) console.error(`${req.method} ${req.url?.split("?")[0]} failed:`, error);
  if (res.headersSent || res.destroyed) {
    res.destroy();
    return;
  }
  // The rest of a rejected upload is not worth receiving.
  if (!req.complete) res.setHeader("Connection", "close");
  json(res, known ? error.status : 500, {
    error: publicMessage(error),
    code: known ? error.code : "internal_error",
  } satisfies ApiError);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 64 * 1024) throw new SecurityError("Request is too large", "too_large", 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new SecurityError("Invalid JSON", "invalid_json", 400);
  }
}
