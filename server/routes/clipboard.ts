import type { MacClipboardRequest } from "../../shared/types.ts";
import { readJson } from "../http/request.ts";
import { HttpError } from "../lib/errors.ts";
import { checkClipboardText, pasteboardOf, takeClipboard, type Pasteboard } from "../services/pasteboard.ts";
import type { SharedClipboard } from "../services/shared-clipboard.ts";
import type { Network } from "../tailscale/network.ts";
import type { Routes } from "./router.ts";

/** 1 MB of text can take several times that as escaped JSON. */
const MAX_BODY_BYTES = 7 * 1024 * 1024;

export function clipboardRoutes(
  network: Network,
  shared: SharedClipboard,
  hostPasteboard: Pasteboard,
): Routes {
  const pasteboard = async (id: string | null) => {
    const device = await network.mac(id);
    return device.isHost ? hostPasteboard : pasteboardOf(device);
  };
  return {
    "GET /api/clipboard": async () => shared.state,

    "GET /api/mac-clipboard": async ({ query }) =>
      takeClipboard(await pasteboard(query.get("device")), query.get("concealed") === "1"),

    // Goes straight to the Mac: not into the shared history, a log or a file.
    "POST /api/mac-clipboard": async ({ req }) => {
      const { deviceId, text, concealed } = parseRequest(await readJson(req, MAX_BODY_BYTES));
      await (await pasteboard(deviceId)).write(text, concealed);
      return { ok: true };
    },
  };
}

function parseRequest(body: unknown): MacClipboardRequest {
  const { deviceId, text, concealed } = (body ?? {}) as Partial<Record<keyof MacClipboardRequest, unknown>>;
  if (typeof deviceId !== "string" || typeof concealed !== "boolean") {
    throw new HttpError("Invalid clipboard request", "invalid_clipboard", 400);
  }
  return { deviceId: deviceId as MacClipboardRequest["deviceId"], text: checkClipboardText(text), concealed };
}
