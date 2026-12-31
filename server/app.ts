import {
  STATUS_CODES,
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { extname } from "node:path";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { LiveData } from "./collectors/live-data.ts";
import { authorize } from "./http/guard.ts";
import { decodePath, limitIdleBody, parseUrl } from "./http/request.ts";
import { sendError, sendJson, setSecurityHeaders } from "./http/respond.ts";
import { sendStatic } from "./http/static.ts";
import { config } from "./lib/config.ts";
import { HttpError } from "./lib/errors.ts";
import { endPrograms } from "./lib/exec.ts";
import { agentRoutes } from "./routes/agents.ts";
import { appIconRoutes } from "./routes/app-icons.ts";
import { clipboardRoutes } from "./routes/clipboard.ts";
import { deviceRoutes } from "./routes/devices.ts";
import { fileRoutes } from "./routes/files.ts";
import { createRouter } from "./routes/router.ts";
import { socketRoutes } from "./routes/sockets.ts";
import { trustRoutes } from "./routes/trust.ts";
import { workRoutes } from "./routes/work.ts";
import { AppControl } from "./services/app-control.ts";
import { AppIcons } from "./services/app-icons.ts";
import { EventHub } from "./services/event-hub.ts";
import { macPasteboard, type Pasteboard } from "./services/pasteboard.ts";
import { ProcessControl } from "./services/process-control.ts";
import { endTerminals } from "./services/terminal.ts";
import { Network } from "./tailscale/network.ts";
import { WhoIs, type WhoisCommand } from "./trust/identity.ts";
import { TrustStore } from "./trust/store.ts";
import { ApprovalRequired, Trust } from "./trust/trust.ts";
import { sendWaitingPage } from "./trust/waiting-page.ts";

const HEARTBEAT_MS = 25_000;
const IDLE_BODY_MS = 120_000;
/** launchd ends Fleet by force after five seconds. */
const STOP_MS = 3000;
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;

export interface FleetApp {
  /** One server per bind address; all of them share the same state. */
  createServer(): Server;
  network: Network;
  start(): Promise<void>;
  /** Closes all connections and waits, for a few seconds at most, until nothing that Fleet started is left. */
  stop(): Promise<void>;
}

export interface AppOptions {
  network?: Network;
  whois?: WhoisCommand;
  pasteboard?: Pasteboard;
  apps?: AppControl;
  processes?: ProcessControl;
  clientDir?: string;
  idleBodyMs?: number;
}

/**
 * Whether a person has opened this address. Programs and scripts get an error instead, and so do
 * images and frames of other websites. Browsers send the "sec-" headers over HTTPS only.
 */
function wantsPage(req: IncomingMessage): boolean {
  const { method, headers } = req;
  if (method !== "GET" || !headers.accept?.includes("text/html")) return false;
  // Fleet's service worker passes page loads on as requests of its own.
  const fromHere = headers["sec-fetch-site"] === "same-origin";
  if (!fromHere && (headers["sec-fetch-dest"] ?? "document") !== "document") return false;
  const { pathname } = parseUrl(req);
  return !/^\/(api|ws)(\/|$)/.test(pathname) && !extname(pathname);
}

export function createApp(options: AppOptions = {}): FleetApp {
  const {
    pasteboard = macPasteboard,
    apps = new AppControl(),
    clientDir = config.clientDir,
    idleBodyMs = IDLE_BODY_MS,
  } = options;
  const network = options.network ?? new Network();
  const trust = new Trust(network, new WhoIs(options.whois), new TrustStore());
  const live = new LiveData(network);
  const processes = options.processes ?? new ProcessControl(live.agents.sample);
  const hub = new EventHub(network, live, pasteboard, trust);
  const findRoute = createRouter(
    deviceRoutes(network, live),
    agentRoutes(live, hub, apps, processes),
    trustRoutes(trust),
    workRoutes(network),
    appIconRoutes(new AppIcons()),
    fileRoutes(network),
    clipboardRoutes(network, hub.clipboard, pasteboard),
  );
  const findSocket = socketRoutes(network, hub);
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const alive = new WeakSet<WebSocket>();
  let heartbeat: NodeJS.Timeout | undefined;

  async function handle(req: IncomingMessage, res: ServerResponse) {
    setSecurityHeaders(res);
    try {
      const client = await authorize(req, network, trust, "http");
      if (req.socket.destroyed) return; // It has emitted "close" already.
      res.once(
        "close",
        trust.open(client, () => req.socket.destroy()),
      );
      const { pathname, searchParams: query } = parseUrl(req);
      const method = req.method === "HEAD" ? "GET" : req.method;
      if (method !== "GET") limitIdleBody(req, idleBodyMs);
      if (pathname.startsWith("/api/")) {
        const { handler, id } = findRoute(`${method} ${pathname}`);
        const body = await handler({ req, res, query, id, client });
        if (body !== undefined) sendJson(res, body);
      } else if (method === "GET") {
        await sendStatic(req, res, clientDir, decodePath(pathname));
      } else {
        throw new HttpError("Method not allowed", "method_not_allowed", 405);
      }
    } catch (error) {
      if (error instanceof ApprovalRequired && wantsPage(req)) {
        sendWaitingPage(res, error.node, trust.ask(error));
      } else sendError(req, res, error);
    }
  }

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => socket.destroy());
    try {
      const client = await authorize(req, network, trust, "websocket");
      if (socket.destroyed) return;
      socket.once(
        "close",
        trust.open(client, () => socket.destroy()),
      );
      const { pathname, searchParams: query } = parseUrl(req);
      const connect = await findSocket(pathname, query, client);
      wss.handleUpgrade(req, socket, head, (ws) => {
        alive.add(ws);
        ws.on("pong", () => alive.add(ws));
        ws.on("error", () => ws.terminate());
        connect(ws);
      });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error("upgrade failed:", error);
      socket.end(
        `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
    }
  }

  return {
    network,
    createServer() {
      const server = createServer((req, res) => void handle(req, res));
      server.requestTimeout = 0; // Large uploads take a while; limitIdleBody ends stalled ones.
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
        void trust.recheck();
      }, HEARTBEAT_MS);
    },
    async stop() {
      clearInterval(heartbeat);
      hub.stop();
      for (const ws of wss.clients) ws.terminate();
      await Promise.all([endTerminals(STOP_MS), endPrograms(STOP_MS)]);
    },
  };
}
