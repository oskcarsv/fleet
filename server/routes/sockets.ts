import type { WebSocket } from "ws";
import { HttpError, publicMessage } from "../lib/errors.ts";
import { hostFolder } from "../security/host-folder.ts";
import type { EventHub } from "../services/event-hub.ts";
import { clampSize, openTerminal, parseSessionName } from "../services/terminal.ts";
import { proxyVnc } from "../services/vnc.ts";
import type { Network } from "../tailscale/network.ts";
import type { Client } from "../trust/trust.ts";

type Connect = (ws: WebSocket) => void;

/** Checks a WebSocket request before the handshake and returns what to do after it. */
export function socketRoutes(network: Network, hub: EventHub) {
  const routes: Record<string, (query: URLSearchParams, client: Client) => Promise<Connect>> = {
    "/ws/events": async (_query, client) => {
      const source =
        (client.node ? network.deviceForNode(client.node.id) : network.hostDevice)?.name ?? client.name;
      return (ws) => hub.connect(ws, source);
    },

    "/ws/terminal": async (query) => {
      const device = await network.mac(query.get("device"));
      const session = parseSessionName(query.get("session"));
      const create = query.get("create") === "1";
      const requested = query.get("folder");
      if (requested && !device.isHost) {
        throw new HttpError("Folders open only on the host", "unsupported_device", 400);
      }
      const folder = requested ? await hostFolder(requested) : null;
      const cols = clampSize(query.get("cols"), 80);
      const rows = clampSize(query.get("rows"), 24);
      return (ws) => {
        try {
          openTerminal(ws, device, { session, create, folder, cols, rows });
        } catch (error) {
          // Browsers hide failed handshakes, so report this inside the socket.
          ws.send(JSON.stringify({ type: "error", message: publicMessage(error) }));
          ws.close();
        }
      };
    },

    "/ws/vnc": async (query) => {
      const device = await network.mac(query.get("device"));
      return (ws) => proxyVnc(ws, device);
    },
  };

  return (pathname: string, query: URLSearchParams, client: Client): Promise<Connect> => {
    const route = Object.hasOwn(routes, pathname) ? routes[pathname] : undefined;
    if (!route) throw new HttpError("Not found", "not_found", 404);
    return route(query, client);
  };
}
