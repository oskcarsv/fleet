import { required } from "../http/request.ts";
import { filesOf } from "../services/files/index.ts";
import type { Network } from "../tailscale/network.ts";
import type { Routes } from "./router.ts";

export function fileRoutes(network: Network): Routes {
  const files = async (query: URLSearchParams) => filesOf(await network.mac(query.get("device")));
  return {
    "GET /api/files": async ({ query }) => (await files(query)).list(query.get("path") ?? undefined),

    "GET /api/files/content": async ({ req, res, query }) => {
      const store = await files(query);
      await store.send(req, res, required(query, "path"), query.get("download") === "1");
    },

    "POST /api/files/upload": async ({ req, res, query }) => {
      const store = await files(query);
      const saved = await store.receive(req, {
        directory: required(query, "path"),
        name: required(query, "name"),
        overwrite: query.get("overwrite") === "1",
      });
      res.statusCode = 201;
      return saved;
    },
  };
}
