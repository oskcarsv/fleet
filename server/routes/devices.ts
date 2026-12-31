import type { HealthResponse, PingResponse, PowerResponse } from "../../shared/types.ts";
import type { LiveData } from "../collectors/live-data.ts";
import { readJson } from "../http/request.ts";
import { config } from "../lib/config.ts";
import { parsePowerRequest, runPowerAction } from "../services/power.ts";
import type { Network } from "../tailscale/network.ts";
import type { Routes } from "./router.ts";

export function deviceRoutes(network: Network, live: LiveData): Routes {
  return {
    "GET /api/health": async ({ client }) =>
      ({
        status: "ok",
        version: config.version,
        hostDevice: network.hostDevice.id,
        clientDevice: (client.node ? network.deviceForNode(client.node.id) : network.hostDevice)?.id ?? null,
        uptimeSeconds: Math.floor(process.uptime()),
      }) satisfies HealthResponse,

    "GET /api/devices": () => network.refresh(),

    "GET /api/devices/:id/ping": async ({ id }) => {
      const { id: deviceId } = await network.device(id);
      return { deviceId, latencyMs: await network.ping(deviceId) } satisfies PingResponse;
    },

    "GET /api/telemetry/:id": async ({ id }) => live.telemetry(await network.device(id)),
    "GET /api/traffic": () => live.traffic(),

    "POST /api/power": async ({ req, client }) => {
      const { deviceId, action } = parsePowerRequest(await readJson(req));
      console.log(`power: ${action} on ${deviceId} requested by ${client.address}`);
      const message = await runPowerAction(await network.mac(deviceId), action);
      return { ok: true, message } satisfies PowerResponse;
    },
  };
}
