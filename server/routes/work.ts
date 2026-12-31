import { listServices } from "../collectors/local-services.ts";
import { listTmuxSessions } from "../collectors/tmux.ts";
import { readJson } from "../http/request.ts";
import { killTmuxSession, parseKillRequest } from "../services/tmux.ts";
import type { Network } from "../tailscale/network.ts";
import type { Routes } from "./router.ts";

/** What is running on the Macs: services and tmux sessions. */
export function workRoutes(network: Network): Routes {
  return {
    "GET /api/services": () => listServices(),
    "GET /api/tmux": async ({ query }) => listTmuxSessions(await network.mac(query.get("device"))),
    "POST /api/tmux/kill": async ({ req, client }) => {
      const { deviceId, session } = parseKillRequest(await readJson(req));
      const device = await network.mac(deviceId);
      console.log(`tmux: kill of a session on ${device.id} requested by ${client.address}`);
      await killTmuxSession(device, session);
      return { ok: true };
    },
  };
}
