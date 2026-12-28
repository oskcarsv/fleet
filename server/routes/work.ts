import type { LiveData } from "../collectors/live-data.ts";
import { listServices } from "../collectors/local-services.ts";
import { listTmuxSessions } from "../collectors/tmux.ts";
import type { Network } from "../tailscale/network.ts";
import type { Routes } from "./router.ts";

/** What is running on the Macs: agents, T3 Code threads, services and tmux sessions. */
export function workRoutes(network: Network, live: LiveData): Routes {
  return {
    "GET /api/agents": () => live.agents.sample(),
    "GET /api/t3": () => live.t3(),
    "GET /api/services": () => listServices(),
    "GET /api/tmux": async ({ query }) => listTmuxSessions(await network.mac(query.get("device"))),
  };
}
