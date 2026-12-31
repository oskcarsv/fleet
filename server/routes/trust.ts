import type { TrustMode } from "../../shared/types.ts";
import { readJson } from "../http/request.ts";
import { HttpError } from "../lib/errors.ts";
import type { Trust } from "../trust/trust.ts";
import type { Routes } from "./router.ts";

/** Who may use Fleet. Like all routes, these are only for devices that already may. */
export function trustRoutes(trust: Trust): Routes {
  return {
    "GET /api/trust": async ({ client }) => trust.state(client),

    "POST /api/trust/approve": async ({ req, client }) => {
      const body = await readJson(req);
      trust.approve(client, text(body, "id"), text(body, "code"));
      return { ok: true };
    },

    "POST /api/trust/deny": async ({ req, client }) => {
      trust.deny(client, text(await readJson(req), "id"));
      return { ok: true };
    },

    "POST /api/trust/revoke": async ({ req, client }) => {
      trust.revoke(client, text(await readJson(req), "id"));
      return { ok: true };
    },

    "POST /api/trust/mode": async ({ req, client }) => {
      const mode = text(await readJson(req), "mode");
      if (mode !== "owner" && mode !== "approved-only") {
        throw new HttpError("Unknown mode", "invalid_mode", 400);
      }
      trust.setMode(client, mode satisfies TrustMode);
      return { ok: true };
    },
  };
}

function text(body: unknown, name: string): string {
  const value = (body as Record<string, unknown> | null)?.[name];
  if (typeof value !== "string" || value.length === 0 || value.length > 200) {
    throw new HttpError(`Missing "${name}"`, "missing_parameter", 400);
  }
  return value;
}
