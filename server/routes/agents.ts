import type { LiveData } from "../collectors/live-data.ts";
import { readJson } from "../http/request.ts";
import { RateLimit } from "../lib/rate-limit.ts";
import { parseAppRequest, type AppControl } from "../services/app-control.ts";
import type { EventHub } from "../services/event-hub.ts";
import { parseStopRequest, type ProcessControl } from "../services/process-control.ts";
import { parseMessageRequest, sendT3Message } from "../services/t3-messages.ts";
import type { Routes } from "./router.ts";

/** Coding agents, their apps and T3 Code threads on the host. */
export function agentRoutes(
  live: LiveData,
  hub: EventHub,
  apps: AppControl,
  processes: ProcessControl,
): Routes {
  const limit = new RateLimit(20, 60_000);
  return {
    "GET /api/agents": () => live.agents.sample(),
    "GET /api/apps": () => apps.list(),
    "GET /api/t3": () => live.t3(),

    "POST /api/agents/stop": async ({ req, client }) => {
      limit.take(client.key);
      const request = parseStopRequest(await readJson(req));
      const how = request.force ? "forced end" : "stop";
      console.log(`agents: ${how} of process ${request.id} requested by ${client.address}`);
      try {
        return await processes.stop(request);
      } finally {
        hub.refreshAgents();
      }
    },

    "POST /api/apps": async ({ req, client }) => {
      limit.take(client.key);
      const request = parseAppRequest(await readJson(req));
      console.log(`apps: ${request.action} of ${request.bundleId} requested by ${client.address}`);
      return apps.act(request);
    },

    "POST /api/t3/message": async ({ req, client }) => {
      limit.take(client.key);
      const request = parseMessageRequest(await readJson(req, 256 * 1024));
      console.log(`t3: message to ${request.threadId} requested by ${client.address}`);
      await sendT3Message(request, await live.t3());
      hub.refreshThreads();
      return { ok: true };
    },
  };
}
