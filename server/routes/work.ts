import type { LiveData } from "../collectors/live-data.ts";
import { listServices } from "../collectors/local-services.ts";
import { listTmuxSessions } from "../collectors/tmux.ts";
import { readJson } from "../http/request.ts";
import { killTmuxSession, parseKillRequest } from "../services/tmux.ts";
import type { Network } from "../tailscale/network.ts";
import type { Routes } from "./router.ts";

/** What is running on the Macs: agents, T3 Code threads, services and tmux sessions. */
export function workRoutes(network: Network, live: LiveData): Routes {
  return {
    "GET /api/agents": () => live.agents.sample(),
    "GET /api/t3": () => live.t3(),
    "GET /api/services": () => listServices(),
    "GET /api/tmux": async ({ query }) => listTmuxSessions(await network.mac(query.get("device"))),
    "POST /api/tmux/kill": async ({ req, client }) => {
      const { deviceId, session } = parseKillRequest(await readJson(req));
      const device = await network.mac(deviceId);
      console.log(`tmux: kill of a session on ${device.id} requested by ${client}`);
      await killTmuxSession(device, session);
      return { ok: true };
    },
  };
}
